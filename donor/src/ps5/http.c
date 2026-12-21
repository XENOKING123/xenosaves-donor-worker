/*
 * XenoSaves donor worker (XenoDonor.elf), based on garlic-worker v1.7.9.
 *
 * Based on GarlicTransfer / garlic-worker by earthonion (GPL-3.0), modified by XenoSaves.
 * This program is free software under the GNU General Public License version 3; see LICENSE.
 * Changes against upstream are listed in XENO-CHANGES.md.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <fcntl.h>
#include <errno.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <netinet/in.h>
#include <arpa/inet.h>
#include <pthread.h>

#include "http.h"
#include "json.h"
#include "util.h"
#include "log.h"

/* ── PS5 DNS resolution via SceNet ────────────────────────────── */

int sceNetInit(void);
int sceNetPoolCreate(const char *name, int size, int flags);
int sceNetResolverCreate(const char *name, int poolid, int flags);
int sceNetResolverStartNtoa(int rid, const char *hostname,
                             struct in_addr *addr, int timeout,
                             int retries, int flags);
int sceNetResolverDestroy(int rid);
int sceNetPoolDestroy(int poolid);

static int g_net_pool = -1;
static pthread_mutex_t g_net_init_mutex = PTHREAD_MUTEX_INITIALIZER;

static void net_init_once(void) {
    pthread_mutex_lock(&g_net_init_mutex);
    if (g_net_pool < 0) {
        sceNetInit();
        g_net_pool = sceNetPoolCreate("garlic", 16 * 1024, 0);
    }
    pthread_mutex_unlock(&g_net_init_mutex);
}

static in_addr_t resolve_host(const char *host) {
    /* Try as IP address first */
    in_addr_t ip = inet_addr(host);
    if (ip != INADDR_NONE) return ip;

    /* DNS resolution */
    net_init_once();
    if (g_net_pool < 0) return INADDR_NONE;

    int rid = sceNetResolverCreate("res", g_net_pool, 0);
    if (rid < 0) return INADDR_NONE;

    struct in_addr resolved;
    int ret = sceNetResolverStartNtoa(rid, host, &resolved, 5000000, 3, 0);
    sceNetResolverDestroy(rid);

    if (ret < 0) return INADDR_NONE;
    return resolved.s_addr;
}

/* ── Internal helpers ──────────────────────────────────────────── */

int http_tcp_connect(const char *host, int port) {
    int sock = socket(AF_INET, SOCK_STREAM, 0);
    if (sock < 0) return -1;

    /* 30 second timeouts */
    struct timeval tv = {30, 0};
    setsockopt(sock, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
    setsockopt(sock, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));

    /* XenoSaves: bigger socket buffers, set before connect() so the TCP window can grow. With the console's default
     * buffers (about 64 KB to receive, 32 KB to send) a transfer to a server 70 ms away is capped near 1 MB/s down
     * and 0.4 MB/s up whatever the line can do. The largest size the kernel accepts is used; a refusal is ignored. */
    {
        static const int sizes[] = {4 * 1024 * 1024, 2 * 1024 * 1024, 1024 * 1024, 512 * 1024, 256 * 1024};
        for (unsigned i = 0; i < sizeof(sizes) / sizeof(sizes[0]); i++)
            if (setsockopt(sock, SOL_SOCKET, SO_RCVBUF, &sizes[i], sizeof(int)) == 0) break;
        for (unsigned i = 0; i < sizeof(sizes) / sizeof(sizes[0]); i++)
            if (setsockopt(sock, SOL_SOCKET, SO_SNDBUF, &sizes[i], sizeof(int)) == 0) break;
    }

    in_addr_t ip = resolve_host(host);
    if (ip == INADDR_NONE) {
        close(sock);
        return -1;
    }

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_port = htons(port);
    addr.sin_addr.s_addr = ip;

    if (connect(sock, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        close(sock);
        return -1;
    }
    return sock;
}

static int send_all(int sock, const void *buf, int len) {
    const char *p = buf;
    int remaining = len;
    while (remaining > 0) {
        ssize_t n = send(sock, p, remaining, 0);
        if (n <= 0) return -1;
        p += n;
        remaining -= n;
    }
    return 0;
}

/* Read until \r\n\r\n, return header length (including \r\n\r\n).
 * Header is stored in buf (null-terminated). */
static int recv_headers(int sock, char *buf, int buf_size) {
    int total = 0;
    while (total < buf_size - 1) {
        ssize_t n = recv(sock, buf + total, 1, 0);
        if (n <= 0) break;
        total++;
        if (total >= 4 &&
            buf[total-4] == '\r' && buf[total-3] == '\n' &&
            buf[total-2] == '\r' && buf[total-1] == '\n') {
            buf[total] = 0;
            return total;
        }
    }
    buf[total] = 0;
    return total;
}

static int parse_status(const char *header) {
    /* HTTP/1.x NNN ... */
    const char *p = strchr(header, ' ');
    if (!p) return 0;
    return atoi(p + 1);
}

static int parse_content_length(const char *header) {
    const char *p = strcasestr(header, "Content-Length:");
    if (!p) return -1;
    return atoi(p + 15);
}

/* Read exactly n bytes from socket */
static int recv_exact(int sock, void *buf, int n) {
    char *p = buf;
    int remaining = n;
    while (remaining > 0) {
        ssize_t r = recv(sock, p, remaining, 0);
        if (r <= 0) break;
        p += r;
        remaining -= r;
    }
    return n - remaining;
}

/* Build and send an HTTP request */
static int send_request(int sock, const char *method, const char *host,
                        const char *path, const char *worker_key,
                        const char *content_type, int content_length) {
    char hdr[2048];
    int pos = 0;
    pos += snprintf(hdr + pos, sizeof(hdr) - pos,
                    "%s %s HTTP/1.0\r\n"
                    "Host: %s\r\n",
                    method, path, host);
    pos += snprintf(hdr + pos, sizeof(hdr) - pos,
                    "User-Agent: xeno-donor-worker/" WORKER_VERSION " (PS5; PS4-saves; garlic-worker-protocol)\r\n"
                    "Accept-Encoding: identity\r\n");
    if (worker_key && worker_key[0])
        pos += snprintf(hdr + pos, sizeof(hdr) - pos,
                        "X-Worker-Key: %s\r\n", worker_key);
    if (content_type)
        pos += snprintf(hdr + pos, sizeof(hdr) - pos,
                        "Content-Type: %s\r\n", content_type);
    if (content_length >= 0)
        pos += snprintf(hdr + pos, sizeof(hdr) - pos,
                        "Content-Length: %d\r\n", content_length);
    pos += snprintf(hdr + pos, sizeof(hdr) - pos, "\r\n");

    return send_all(sock, hdr, pos);
}

/* ── Public API ────────────────────────────────────────────────── */

int http_get(const char *host, int port, const char *path,
             const char *worker_key, http_response_t *resp) {
    memset(resp, 0, sizeof(*resp));

    int sock = http_tcp_connect(host, port);
    if (sock < 0) return -1;

    if (send_request(sock, "GET", host, path, worker_key, NULL, -1) < 0) {
        close(sock);
        return -1;
    }

    char hdr[4096];
    recv_headers(sock, hdr, sizeof(hdr));
    resp->status = parse_status(hdr);

    int cl = parse_content_length(hdr);
    if (cl > 0) {
        int to_read = cl < HTTP_BODY_MAX - 1 ? cl : HTTP_BODY_MAX - 1;
        resp->body_len = recv_exact(sock, resp->body, to_read);
    } else if (cl < 0) {
        /* No content-length, read until close */
        resp->body_len = 0;
        while (resp->body_len < HTTP_BODY_MAX - 1) {
            ssize_t n = recv(sock, resp->body + resp->body_len,
                             HTTP_BODY_MAX - 1 - resp->body_len, 0);
            if (n <= 0) break;
            resp->body_len += n;
        }
    }
    resp->body[resp->body_len] = 0;

    close(sock);
    return 0;
}

int http_post_json(const char *host, int port, const char *path,
                   const char *json_body, const char *worker_key,
                   http_response_t *resp) {
    memset(resp, 0, sizeof(*resp));

    int sock = http_tcp_connect(host, port);
    if (sock < 0) return -1;

    int body_len = json_body ? strlen(json_body) : 0;
    if (send_request(sock, "POST", host, path, worker_key,
                     "application/json", body_len) < 0) {
        close(sock);
        return -1;
    }

    if (body_len > 0)
        send_all(sock, json_body, body_len);

    char hdr[4096];
    recv_headers(sock, hdr, sizeof(hdr));
    resp->status = parse_status(hdr);

    int cl = parse_content_length(hdr);
    if (cl > 0) {
        int to_read = cl < HTTP_BODY_MAX - 1 ? cl : HTTP_BODY_MAX - 1;
        resp->body_len = recv_exact(sock, resp->body, to_read);
    } else if (cl < 0) {
        resp->body_len = 0;
        while (resp->body_len < HTTP_BODY_MAX - 1) {
            ssize_t n = recv(sock, resp->body + resp->body_len,
                             HTTP_BODY_MAX - 1 - resp->body_len, 0);
            if (n <= 0) break;
            resp->body_len += n;
        }
    }
    resp->body[resp->body_len] = 0;

    close(sock);
    return 0;
}

int http_post_binary(const char *host, int port, const char *path,
                     const void *data, int data_len,
                     const char *worker_key, http_response_t *resp) {
    memset(resp, 0, sizeof(*resp));

    int sock = http_tcp_connect(host, port);
    if (sock < 0) return -1;

    if (send_request(sock, "POST", host, path, worker_key,
                     "application/octet-stream", data_len) < 0) {
        close(sock);
        return -1;
    }

    if (data_len > 0)
        send_all(sock, data, data_len);

    char hdr[4096];
    recv_headers(sock, hdr, sizeof(hdr));
    resp->status = parse_status(hdr);

    int cl = parse_content_length(hdr);
    if (cl > 0) {
        int to_read = cl < HTTP_BODY_MAX - 1 ? cl : HTTP_BODY_MAX - 1;
        resp->body_len = recv_exact(sock, resp->body, to_read);
    } else if (cl < 0) {
        resp->body_len = 0;
        while (resp->body_len < HTTP_BODY_MAX - 1) {
            ssize_t n = recv(sock, resp->body + resp->body_len,
                             HTTP_BODY_MAX - 1 - resp->body_len, 0);
            if (n <= 0) break;
            resp->body_len += n;
        }
    }
    resp->body[resp->body_len] = 0;

    close(sock);
    return 0;
}

int http_download_to_file(const char *host, int port, const char *path,
                          const char *worker_key, const char *dest_path) {
    int sock = http_tcp_connect(host, port);
    if (sock < 0) return -1;

    if (send_request(sock, "GET", host, path, worker_key, NULL, -1) < 0) {
        close(sock);
        return -1;
    }

    char hdr[4096];
    recv_headers(sock, hdr, sizeof(hdr));
    int status = parse_status(hdr);
    if (status != 200) {
        close(sock);
        return status > 0 ? status : -1;
    }

    int fd = open(dest_path, O_CREAT | O_WRONLY | O_TRUNC, 0644);
    if (fd < 0) {
        close(sock);
        return -1;
    }

    int cl = parse_content_length(hdr);
    char buf[BUF_SIZE];

    if (cl > 0) {
        int remaining = cl;
        while (remaining > 0) {
            int to_read = remaining < (int)sizeof(buf) ? remaining : (int)sizeof(buf);
            ssize_t n = recv(sock, buf, to_read, 0);
            if (n <= 0) break;
            write(fd, buf, n);
            remaining -= n;
        }
    } else {
        /* Read until close */
        ssize_t n;
        while ((n = recv(sock, buf, sizeof(buf), 0)) > 0)
            write(fd, buf, n);
    }

    close(fd);
    close(sock);
    return status;
}

/* XenoSaves: the result is sent in pieces of XENO_UPLOAD_PIECE bytes over XENO_UPLOAD_STREAMS connections at once. */
#define XENO_UPLOAD_PIECE   (256 * 1024)
#define XENO_UPLOAD_STREAMS 6
#define XENO_ZERO_LIST_MAX  8000

typedef struct {
    const char *host;
    int port;
    const char *base_path;
    const char *upload_id;
    const char *key;
    int fd;
    int64_t file_size;
    int piece;
    int total_chunks;
    unsigned char *skip;    /* skip[i] = 1: piece i is all zero and is not sent (named in "complete" instead) */
    int next;               /* the next piece nobody has taken (under mu) */
    int failed;             /* set when a piece could not be sent after 3 tries (under mu) */
    pthread_mutex_t mu;
} xeno_upload_t;

static void *xeno_upload_worker(void *arg) {
    xeno_upload_t *c = (xeno_upload_t *)arg;
    char *buf = malloc((size_t)c->piece);
    http_response_t *resp = calloc(1, sizeof(*resp));
    if (!buf || !resp) {
        free(buf);
        free(resp);
        pthread_mutex_lock(&c->mu);
        c->failed = 1;
        pthread_mutex_unlock(&c->mu);
        return NULL;
    }
    for (;;) {
        pthread_mutex_lock(&c->mu);
        int i = (c->failed || c->next >= c->total_chunks) ? -1 : c->next++;
        pthread_mutex_unlock(&c->mu);
        if (i < 0) break;
        if (c->skip && c->skip[i]) continue;

        int len = c->piece;
        if ((int64_t)(i + 1) * c->piece > c->file_size)
            len = (int)(c->file_size - (int64_t)i * c->piece);
        int got = 0;
        while (got < len) {
            ssize_t n = pread(c->fd, buf + got, (size_t)(len - got), (off_t)((int64_t)i * c->piece + got));
            if (n <= 0) break;
            got += (int)n;
        }
        int ok = 0;
        if (got == len) {
            char chunk_path[MAX_PATH_LEN];
            snprintf(chunk_path, sizeof(chunk_path), "%s/chunk/%d?upload_id=%s", c->base_path, i, c->upload_id);
            for (int attempt = 0; attempt < 3; attempt++) {
                if (http_post_binary(c->host, c->port, chunk_path, buf, len, c->key, resp) == 0 && resp->status == 200) {
                    ok = 1;
                    break;
                }
                garlic_log("[Garlic] Chunk %d/%d attempt %d failed, retrying...\n", i + 1, c->total_chunks, attempt + 1);
                sleep(1 << attempt);
            }
        } else {
            garlic_log("[Garlic] Short read on chunk %d\n", i);
        }
        if (!ok) {
            garlic_log("[Garlic] Chunk %d/%d failed after 3 attempts\n", i + 1, c->total_chunks);
            pthread_mutex_lock(&c->mu);
            c->failed = 1;
            pthread_mutex_unlock(&c->mu);
            break;
        }
        garlic_log("[Garlic] Chunk %d/%d uploaded (%d bytes)\n", i + 1, c->total_chunks, len);
    }
    free(buf);
    free(resp);
    return NULL;
}

int http_upload_file_chunked(const char *host, int port,
                             const char *base_path, const char *src_path,
                             const char *worker_key) {
    struct stat st;
    if (stat(src_path, &st) < 0) return -1;
    int64_t file_size = st.st_size;

    int fd = open(src_path, O_RDONLY);
    if (fd < 0) return -1;

    /* Step 1: Init chunked upload.
     * XenoSaves: ask for smaller pieces so several can be sent at the same time. One TCP stream from the console is
     * what limited the result upload to about 0.4 MB/s; the server answers with the piece size it will use. A server
     * that does not know the field answers without it (and expects CHUNK_SIZE pieces): then one stream, as before. */
    char init_body[160];
    snprintf(init_body, sizeof(init_body), "{\"total_size\":%lld,\"chunk_size\":%d}",
             (long long)file_size, XENO_UPLOAD_PIECE);

    char init_path[MAX_PATH_LEN];
    snprintf(init_path, sizeof(init_path), "%s/init", base_path);

    http_response_t *resp = calloc(1, sizeof(*resp));
    if (!resp) {
        close(fd);
        return -1;
    }
    if (http_post_json(host, port, init_path, init_body, worker_key, resp) < 0 ||
        resp->status != 200) {
        close(fd);
        garlic_log("[Garlic] Chunk init failed (status=%d)\n", resp->status);
        free(resp);
        return -1;
    }

    char upload_id[128];
    if (json_get_string(resp->body, "upload_id", upload_id, sizeof(upload_id)) < 0) {
        close(fd);
        garlic_log("[Garlic] No upload_id in init response\n");
        free(resp);
        return -1;
    }

    int piece = CHUNK_SIZE;
    int streams = 1;
    int can_skip = 0;
    {
        int answered = 0;
        if (json_get_int(resp->body, "chunk_size", &answered) == 0 && answered == XENO_UPLOAD_PIECE) {
            piece = XENO_UPLOAD_PIECE;
            streams = XENO_UPLOAD_STREAMS;
            json_get_bool(resp->body, "zero_pieces", &can_skip);
        }
    }
    free(resp);

    /* Step 2: Upload chunks, `streams` of them at a time, each on its own connection. */
    int total_chunks = (int)((file_size + piece - 1) / piece);
    if (streams > total_chunks) streams = total_chunks;
    if (streams < 1) streams = 1;
    xeno_upload_t up;
    memset(&up, 0, sizeof(up));
    up.host = host; up.port = port; up.base_path = base_path; up.upload_id = upload_id; up.key = worker_key;
    up.fd = fd; up.file_size = file_size; up.piece = piece; up.total_chunks = total_chunks;
    pthread_mutex_init(&up.mu, NULL);

    /* Pieces that are all zero are not sent: half of a fresh save image is empty. Only when the server said it takes them. */
    char *zero_list = NULL;
    int skipped = 0;
    if (can_skip) {
        up.skip = calloc((size_t)total_chunks, 1);
        zero_list = calloc(1, XENO_ZERO_LIST_MAX + 32);
        char *scan = malloc((size_t)piece);
        if (up.skip && zero_list && scan) {
            size_t used = 0;
            int run_start = -1, run_end = -1;
            for (int i = 0; i <= total_chunks; i++) {
                int is_zero = 0;
                if (i < total_chunks) {
                    int len = piece;
                    if ((int64_t)(i + 1) * piece > file_size) len = (int)(file_size - (int64_t)i * piece);
                    int got = 0;
                    while (got < len) {
                        ssize_t n = pread(fd, scan + got, (size_t)(len - got), (off_t)((int64_t)i * piece + got));
                        if (n <= 0) break;
                        got += (int)n;
                    }
                    if (got == len) {
                        is_zero = 1;
                        const uint64_t *w = (const uint64_t *)scan;
                        int words = len / 8, k = 0;
                        for (; k < words; k++) if (w[k]) { is_zero = 0; break; }
                        for (k = words * 8; is_zero && k < len; k++) if (scan[k]) is_zero = 0;
                    }
                }
                if (is_zero) {
                    if (run_start < 0) run_start = i;
                    run_end = i;
                } else if (run_start >= 0) {
                    char item[32];
                    int il = run_start == run_end ? snprintf(item, sizeof(item), "%s%d", used ? "," : "", run_start)
                                                  : snprintf(item, sizeof(item), "%s%d-%d", used ? "," : "", run_start, run_end);
                    if (used + (size_t)il <= XENO_ZERO_LIST_MAX) {
                        memcpy(zero_list + used, item, (size_t)il);
                        used += (size_t)il;
                        for (int k = run_start; k <= run_end; k++) up.skip[k] = 1;
                        skipped += run_end - run_start + 1;
                    }
                    run_start = -1;
                }
            }
        }
        free(scan);
    }
    if (skipped) garlic_log("[Garlic] %d of %d pieces are all zero and are not sent\n", skipped, total_chunks);

    pthread_t threads[XENO_UPLOAD_STREAMS];
    int started = 0;
    for (int t = 1; t < streams; t++) {
        pthread_attr_t attr;
        pthread_attr_init(&attr);
        pthread_attr_setstacksize(&attr, 512 * 1024);
        if (pthread_create(&threads[started], &attr, xeno_upload_worker, &up) == 0) started++;
        pthread_attr_destroy(&attr);
    }
    xeno_upload_worker(&up); /* this thread takes part too (and is the only one if no thread could be made) */
    for (int t = 0; t < started; t++) pthread_join(threads[t], NULL);
    pthread_mutex_destroy(&up.mu);
    close(fd);
    free(up.skip);
    if (up.failed) {
        garlic_log("[Garlic] Chunked upload failed\n");
        free(zero_list);
        return -1;
    }

    /* Step 3: Complete */
    char complete_path[MAX_PATH_LEN];
    snprintf(complete_path, sizeof(complete_path), "%s/complete", base_path);

    http_response_t *cresp = calloc(1, sizeof(*cresp));
    char *complete_body = malloc(256 + XENO_ZERO_LIST_MAX);
    if (!cresp || !complete_body) {
        free(cresp);
        free(complete_body);
        free(zero_list);
        return -1;
    }
    if (skipped && zero_list && zero_list[0])
        snprintf(complete_body, 256 + XENO_ZERO_LIST_MAX, "{\"upload_id\":\"%s\",\"zero\":\"%s\"}", upload_id, zero_list);
    else
        snprintf(complete_body, 256 + XENO_ZERO_LIST_MAX, "{\"upload_id\":\"%s\"}", upload_id);
    free(zero_list);

    if (http_post_json(host, port, complete_path, complete_body, worker_key, cresp) < 0 ||
        cresp->status != 200) {
        garlic_log("[Garlic] Chunk complete failed (status=%d)\n", cresp->status);
        free(cresp);
        free(complete_body);
        return -1;
    }
    free(cresp);
    free(complete_body);

    garlic_log("[Garlic] Chunked upload complete (%lld bytes, %d chunks)\n",
           (long long)file_size, total_chunks);
    return 0;
}

void http_reset_pool(void) {
    if (g_net_pool >= 0) {
        sceNetPoolDestroy(g_net_pool);
        g_net_pool = -1;
    }
    /* Will be recreated on next resolve_host() call */
}

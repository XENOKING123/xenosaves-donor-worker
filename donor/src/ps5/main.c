/*
 * XenoSaves donor worker (XenoDonor.elf), based on garlic-worker v1.7.9.
 *
 * Based on GarlicTransfer / garlic-worker by earthonion (GPL-3.0), modified by XenoSaves.
 * This program is free software under the GNU General Public License version 3; see LICENSE.
 * Changes against upstream are listed in XENO-CHANGES.md.
 *
 * Original description: PS5 save processing worker. Polls the server named in config.ini for
 * jobs (decrypt, encrypt, resign, reregion) and processes them using PS5 PFS operations.
 * XenoSaves: this build only ever connects to the host written in /data/xenosaves/config.ini.
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <signal.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <stdarg.h>

#include "config.h"
#include "worker.h"
#include "savedata.h"
#include "zip.h"
#include "util.h"

/* ── SDK imports ───────────────────────────────────────────────── */
int sceUserServiceInitialize(void *);

typedef struct { char unused[45]; char message[3075]; } notify_request_t;
int sceKernelSendNotificationRequest(int, notify_request_t *, size_t, int);

#include <ps5/kernel.h>
#include "log.h"
#include "killswitch.h"

/* ── Notification ──────────────────────────────────────────────── */
static void notify(const char *fmt, ...) {
    notify_request_t req;
    memset(&req, 0, sizeof(req));
    va_list a;
    va_start(a, fmt);
    vsnprintf(req.message, sizeof(req.message), fmt, a);
    va_end(a);
    sceKernelSendNotificationRequest(0, &req, sizeof(req), 0);
    garlic_log("[XenoDonor] %s\n", req.message);
}

/* ── Main ──────────────────────────────────────────────────────── */
int main(void) {
    /* Name this payload (a name of our own, so it is never mistaken for the stock Garlic worker) */
    syscall(SYS_thr_set_name, -1, "XenoDonor.elf");

    /* Initialize PS5 services */
    sceUserServiceInitialize(0);
    kernel_set_ucred_authid(getpid(), 0x4800000000000010ULL);
    signal(SIGPIPE, SIG_IGN);

    /* Initialize subsystems */
    savedata_init();
    zip_init_crc();

    /* Create work directories */
    mkdir(XENO_DATA_DIR, 0777);
    mkdir(XENO_WORK_DIR, 0777);
    mkdir("/data/save_files", 0777);

    /* Initialize file logging */
    log_init();

    /* Load config */
    worker_config_t cfg;
    config_load(XENO_CONFIG_PATH, &cfg);
    garlic_log("[XenoDonor] XenoSaves donor worker " WORKER_VERSION " starting (GPL-3.0, based on garlic-worker by earthonion)\n");

    /* Start kill switch listener (local TCP port, "kill" stops this process) */
    killswitch_start(cfg.kill_port);

    /* XenoSaves: no server configured means no connection at all. The upstream build fell back to
     * its own public server here; this one logs and waits. It re-reads config.ini every 30 seconds,
     * so a donor who fills in serverHost, serverPort and workerKey does not have to reload the ELF.
     * Nothing below this loop can run without a configured host. */
    if (!config_is_ready(&cfg)) {
        notify("XenoSaves donor worker: NOT CONFIGURED. Edit " XENO_CONFIG_PATH " (serverHost, serverPort, workerKey). No connection is made until you do.");
        while (!config_is_ready(&cfg)) {
            garlic_log("[XenoDonor] not configured: set serverHost, serverPort and workerKey in " XENO_CONFIG_PATH "; idle, no connection made\n");
            log_flush();
            sleep(30);
            config_load(XENO_CONFIG_PATH, &cfg);
        }
        garlic_log("[XenoDonor] configuration found, starting\n");
    }

    /* Start worker loop (never returns) */
    if (cfg.connection_mode == 1) {
        notify("XenoSaves donor worker started (TCP %s:%d)", cfg.server_host, cfg.tcp_port);
#ifdef XENO_ENABLE_LOG_STREAM
        log_stream_start(9089);
#endif
        worker_loop_tcp(&cfg);
    } else {
        notify("XenoSaves donor worker started (%s:%d, HTTP x%d)", cfg.server_host, cfg.server_port, cfg.http_workers);
#ifdef XENO_ENABLE_LOG_STREAM
        log_stream_start(9089);
#endif
        worker_loop(&cfg);
    }

    return 0;
}

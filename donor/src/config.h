/*
 * XenoSaves donor worker (XenoDonor.elf), based on garlic-worker v1.7.9.
 *
 * Based on GarlicTransfer / garlic-worker by earthonion (GPL-3.0), modified by XenoSaves.
 * This program is free software under the GNU General Public License version 3; see LICENSE.
 * Changes against upstream are listed in XENO-CHANGES.md.
 */
#ifndef CONFIG_H
#define CONFIG_H

typedef struct {
    char server_host[256];
    int  server_port;
    char worker_key[256];
    int  poll_interval;
    int  connection_mode;  /* 0=http (default), 1=tcp */
    int  tcp_port;         /* default 9090 */
    char work_dir[256];
    int  kill_port;
    int  concurrent_workers;
    int  http_workers;
    int  save_workers;
} worker_config_t;

/* Where the donor keeps its files. Deliberately NOT /data/garlic, so a console that also runs
 * the stock Garlic worker (or the XenoSaves local helper) never has its config overwritten. */
#define XENO_DATA_DIR    "/data/xenosaves"
#define XENO_CONFIG_PATH "/data/xenosaves/config.ini"
#define XENO_WORK_DIR    "/data/xenosaves/work"

int config_load(const char *path, worker_config_t *cfg);

/* 1 only when the donor has put a server host, a valid port and a worker key into config.ini
 * (or the build has compiled them in). Without that the worker never opens a connection. */
int config_is_ready(const worker_config_t *cfg);

#endif

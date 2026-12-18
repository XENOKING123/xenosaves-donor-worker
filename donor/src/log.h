/*
 * XenoSaves donor worker (XenoDonor.elf), based on garlic-worker v1.7.9.
 *
 * Based on GarlicTransfer / garlic-worker by earthonion (GPL-3.0), modified by XenoSaves.
 * This program is free software under the GNU General Public License version 3; see LICENSE.
 * Changes against upstream are listed in XENO-CHANGES.md.
 */
#ifndef LOG_H
#define LOG_H

/* Initialize file logging — opens /data/xenosaves/log.txt for append */
void log_init(void);

/* Write to both stdout and log file */
void garlic_log(const char *fmt, ...) __attribute__((format(printf, 1, 2)));

/* Flush log file to disk */
void log_flush(void);

/* Stream compressed log lines to TCP clients */
void log_stream_start(int port);

#endif

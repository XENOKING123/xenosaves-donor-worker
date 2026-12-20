# xeno-donor-worker: the XenoSaves donor worker (XenoDonor.elf), a PS5 save worker that connects OUT
# to a XenoSaves server, pulls jobs, processes them and uploads the results.
#
# Based on GarlicTransfer / garlic-worker by earthonion (GPL-3.0), modified by XenoSaves.
# Source base: garlic-worker v1.7.9 (commit 59dcf6472c31f0f48ac7976a38b34ac57521d416); see
# XENO-CHANGES.md for every difference. PS5 only: upstream's PS4 sources are not part of this tree
# (see XENO-CHANGES.md) and the worker polls the ps5 job queue only.
#
# Build: make PS5_PAYLOAD_SDK=/path/to/ps5-payload-sdk   (Windows: ps5-worker/build-windows.ps1).
# The ELF is cross-compiled and cannot run on the build host.
#
# There is no default server. By default the ELF contains no host name at all and idles with a
# "not configured" log line until the donor writes serverHost / serverPort / workerKey into
# /data/xenosaves/config.ini. For a private build you may compile a default in:
#   make XENO_SERVER_HOST=donate.example.org XENO_SERVER_PORT=80
# Compiled-in values are only defaults; config.ini still wins.
#
# Self-update is not compiled in at all (see XENO-CHANGES.md). The upstream log stream on TCP 9089
# is off unless the build is made with XENO_LOG_STREAM=1.

PS5_PAYLOAD_SDK ?= /opt/ps5-payload-sdk
WORKER_VERSION ?= v1.7.9-xeno2
XENO_SERVER_HOST ?=
XENO_SERVER_PORT ?= 80
XENO_LOG_STREAM ?= 0

CC    := $(PS5_PAYLOAD_SDK)/bin/prospero-clang
STRIP ?= $(PS5_PAYLOAD_SDK)/bin/prospero-strip

CFLAGS := -O2 -Wall -D_BSD_SOURCE -std=gnu11 -Isrc -Isrc/ps5 \
          -I$(PS5_PAYLOAD_SDK)/target/include -DWORKER_VERSION=\"$(WORKER_VERSION)\" \
          -DXENO_SERVER_PORT=$(XENO_SERVER_PORT)
ifneq ($(strip $(XENO_SERVER_HOST)),)
CFLAGS += -DXENO_SERVER_HOST=\"$(XENO_SERVER_HOST)\"
endif
ifeq ($(XENO_LOG_STREAM),1)
CFLAGS += -DXENO_ENABLE_LOG_STREAM
endif
LDFLAGS := -L$(PS5_PAYLOAD_SDK)/target/lib
LIBS    := -lkernel_sys -lkernel -lSceSystemService -lSceUserService -lSceFsInternalForVsh -lSceNet

SHARED_SRCS := src/config.c src/json.c src/zip.c src/util.c src/log.c src/killswitch.c src/tcp.c
PS5_SRCS    := src/ps5/main.c src/ps5/http.c src/ps5/worker.c src/ps5/savedata.c \
               src/ps5/chives.c src/ps5/chives_io.c src/ps5/metadata_layout.c src/ps5/pfs_rebuild.c
SOURCES     := $(PS5_SRCS) $(SHARED_SRCS)

all: xeno-donor-worker.elf

xeno-donor-worker.elf: Makefile $(SOURCES) $(wildcard src/*.h src/ps5/*.h src/ps5/internal/*.h)
	$(CC) $(CFLAGS) $(LDFLAGS) -o $@ $(SOURCES) $(LIBS)
	$(STRIP) --strip-all $@

clean:
	rm -f xeno-donor-worker.elf

.PHONY: all clean

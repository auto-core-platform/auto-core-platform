/*
 * typst-sandbox <program> [args...]
 * Drops the ability to reach the network or to leave the caller's process group, bounds
 * resources, then execs <program>. Needs no privileges (no_new_privs + seccomp).
 */
#include <errno.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <signal.h>
#include <stddef.h>
#include <stdio.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/syscall.h>
#include <unistd.h>

#if defined(__x86_64__)
#define SANDBOX_ARCH AUDIT_ARCH_X86_64
#elif defined(__aarch64__)
#define SANDBOX_ARCH AUDIT_ARCH_AARCH64
#else
#error "unsupported architecture"
#endif

#define DENY(name)                                                  \
  BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, __NR_##name, 0, 1),           \
      BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM)

static int limit(int resource, rlim_t value) {
  struct rlimit bounds = {value, value};
  return setrlimit(resource, &bounds);
}

int main(int argc, char **argv) {
  struct sock_filter filter[] = {
      BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, arch)),
      BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SANDBOX_ARCH, 1, 0),
      BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS),
      BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, nr)),
#if defined(__x86_64__)
      /* x32 ABI numbers would bypass the list below. */
      BPF_JUMP(BPF_JMP | BPF_JGE | BPF_K, 0x40000000, 0, 1),
      BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS),
#endif
      DENY(socket),
      DENY(socketpair),
      DENY(connect),
      DENY(bind),
      DENY(listen),
      DENY(sendto),
      DENY(sendmsg),
      DENY(io_uring_setup),
      DENY(ptrace),
      DENY(process_vm_readv),
      DENY(process_vm_writev),
      DENY(setsid),
      DENY(setpgid),
      BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
  };
  struct sock_fprog program = {sizeof(filter) / sizeof(filter[0]), filter};

  if (argc < 2) {
    fputs("usage: typst-sandbox <program> [args...]\n", stderr);
    return 126;
  }
  if (prctl(PR_SET_PDEATHSIG, SIGKILL) != 0 || limit(RLIMIT_CORE, 0) != 0 ||
      limit(RLIMIT_CPU, 20) != 0 || limit(RLIMIT_FSIZE, 64UL << 20) != 0 ||
      limit(RLIMIT_AS, 2UL << 30) != 0 ||
      prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0 ||
      prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &program) != 0) {
    perror("typst-sandbox");
    return 126;
  }
  execv(argv[1], argv + 1);
  perror("typst-sandbox: execv");
  return 127;
}

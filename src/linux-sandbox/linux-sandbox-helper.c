/*
 * WP-C / #334 (Refs #153) — Linux PAC worker sandbox helper.
 *
 * One-shot wrapper:
 *   parse inline profile text -> prctl(PR_SET_NO_NEW_PRIVS)
 *   -> Landlock (ABI v1-v4 best-effort) -> seccomp-bpf with TSYNC
 *   -> execvp(execPath realpath).
 *
 * Profile format (newline-separated inline text in argv[1], one entry per line):
 *   exec <real path of the runtime to exec>   (required; must equal realpath(argv[2]))
 *   ro   <path>                               (read + directory read + execute)
 *   rw   <path>                               (read + write; planner only grants device nodes)
 * Blank lines and lines starting with '#' are ignored.
 *
 * Usage:
 *   helper <profile-text> <exec-realpath> [runtime args...]
 *   helper --abi                              (prints Landlock ABI, exit 0 iff ABI >= 1)
 *
 * Exit codes before exec: 2 usage, 3 profile, 4 no_new_privs, 5 Landlock ABI < 1,
 * 6 Landlock apply, 7 seccomp, 8 exec. On success the process image is replaced (no exit).
 *
 * Deny list (OSB-005 §4/§5):
 *   socket(domain in AF_INET | AF_INET6 | AF_NETLINK | AF_UNIX) -> EPERM
 *   connect, bind, listen, sendto, sendmsg -> EPERM
 *   fork, vfork -> EPERM
 *   clone without CLONE_THREAD -> EPERM; clone with CLONE_THREAD -> allowed
 *   clone3 -> ENOSYS (glibc falls back to legacy clone())
 *   io_uring_setup / io_uring_enter / io_uring_register -> EPERM
 * Everything else -> ALLOW (deny list, not syscall allow list; V8 JIT stays untouched).
 * On x86_64, syscall numbers carrying the x32 bit are rejected with ENOSYS so the
 * native-ABI deny list cannot be bypassed through the x32 ABI.
 *
 * Landlock handled rights are selected by the probed ABI:
 *   ABI v1: the 13 v1 filesystem rights; v2 adds REFER; v3 adds TRUNCATE;
 *   ABI >= v4: also handles NET_BIND_TCP | NET_CONNECT_TCP with no rule granted.
 *   v5 IOCTL_DEV and v6 scoped rights are intentionally NOT handled in v1
 *   (documented residual; best-effort v1-v4 subset).
 * Read rules allow EXECUTE as well as READ_FILE/READ_DIR, because Landlock
 * EXECUTE is a separate right and execvp/shared-object mmap require it.
 * rw rules allow only READ_FILE | WRITE_FILE (plus READ_DIR if directory).
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/landlock.h>
#include <linux/seccomp.h>
#include <sched.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>

#ifndef SECCOMP_FILTER_FLAG_TSYNC
#define SECCOMP_FILTER_FLAG_TSYNC (1U << 0)
#endif
#ifndef LANDLOCK_CREATE_RULESET_VERSION
#define LANDLOCK_CREATE_RULESET_VERSION (1U << 0)
#endif
#ifndef LANDLOCK_ACCESS_FS_REFER
#define LANDLOCK_ACCESS_FS_REFER (1ULL << 13)
#endif
#ifndef LANDLOCK_ACCESS_FS_TRUNCATE
#define LANDLOCK_ACCESS_FS_TRUNCATE (1ULL << 14)
#endif
#ifndef LANDLOCK_ACCESS_NET_BIND_TCP
#define LANDLOCK_ACCESS_NET_BIND_TCP (1ULL << 0)
#endif
#ifndef LANDLOCK_ACCESS_NET_CONNECT_TCP
#define LANDLOCK_ACCESS_NET_CONNECT_TCP (1ULL << 1)
#endif

#define WP_LANDLOCK_V1_FS (\
	LANDLOCK_ACCESS_FS_EXECUTE | LANDLOCK_ACCESS_FS_WRITE_FILE | \
	LANDLOCK_ACCESS_FS_READ_FILE | LANDLOCK_ACCESS_FS_READ_DIR | \
	LANDLOCK_ACCESS_FS_REMOVE_DIR | LANDLOCK_ACCESS_FS_REMOVE_FILE | \
	LANDLOCK_ACCESS_FS_MAKE_CHAR | LANDLOCK_ACCESS_FS_MAKE_DIR | \
	LANDLOCK_ACCESS_FS_MAKE_REG | LANDLOCK_ACCESS_FS_MAKE_SOCK | \
	LANDLOCK_ACCESS_FS_MAKE_FIFO | LANDLOCK_ACCESS_FS_MAKE_BLOCK | \
	LANDLOCK_ACCESS_FS_MAKE_SYM)

#define WP_MAX_RULES 512
#define WP_MAX_INSNS 512
#define WP_MAX_PROFILE_BYTES (1024U * 1024U)
#define WP_MAX_LINE_LEN (PATH_MAX + 64U)
#define WP_ERRNO(ERR) (SECCOMP_RET_ERRNO | ((ERR) & SECCOMP_RET_DATA))

struct wp_rule {
	char *path;
	int rw;
};

static struct wp_rule rules[WP_MAX_RULES];
static int rule_count = 0;
static char *declared_exec = NULL;
static struct sock_filter insns[WP_MAX_INSNS];
static int ni = 0;

static void fail_code(int code, const char *what)
{
	int e = errno;
	fprintf(stderr, "[linux-sandbox-helper] %s failed (errno=%d %s)\n", what, e, strerror(e));
	exit(code);
}

static void fail_msg(int code, const char *what)
{
	fprintf(stderr, "[linux-sandbox-helper] %s\n", what);
	exit(code);
}

static int emit(uint16_t code, uint32_t k, uint8_t jt, uint8_t jf)
{
	if (ni >= WP_MAX_INSNS)
		fail_msg(7, "BPF program overflow");
	insns[ni].code = code;
	insns[ni].k = k;
	insns[ni].jt = jt;
	insns[ni].jf = jf;
	return ni++;
}

static void emit_stmt(uint16_t code, uint32_t k)
{
	emit(code, k, 0, 0);
}

/* Simple unconditional-per-syscall deny (all args irrelevant). */
static void add_deny_nr(int nr, uint32_t ret)
{
	emit(BPF_JMP | BPF_JEQ | BPF_K, (uint32_t)nr, 0, 1);
	emit_stmt(BPF_RET | BPF_K, ret);
}

static long landlock_create_ruleset(const void *attr, size_t size, uint32_t flags)
{
	return syscall(__NR_landlock_create_ruleset, attr, size, flags);
}

static int get_landlock_abi(void)
{
	errno = 0;
	long r = landlock_create_ruleset(NULL, 0, LANDLOCK_CREATE_RULESET_VERSION);
	if (r < 0)
		return -errno;
	return (int)r;
}

static void parse_profile(const char *profile_text)
{
	if (!profile_text || profile_text[0] == '\0')
		fail_msg(3, "profile: empty");
	size_t total_len = strnlen(profile_text, WP_MAX_PROFILE_BYTES + 1U);
	if (total_len > WP_MAX_PROFILE_BYTES)
		fail_msg(3, "profile: oversize");

	char *copy = strdup(profile_text);
	if (!copy)
		fail_code(3, "strdup profile");

	char *saveptr = NULL;
	for (char *line = strtok_r(copy, "\n", &saveptr); line != NULL; line = strtok_r(NULL, "\n", &saveptr)) {
		if (strlen(line) > WP_MAX_LINE_LEN)
			fail_msg(3, "profile: oversize line");
		char *p = line;
		while (*p == ' ' || *p == '\t')
			p++;
		char *end = p + strlen(p);
		while (end > p && (end[-1] == '\r' || end[-1] == ' ' || end[-1] == '\t'))
			*--end = '\0';
		if (*p == '\0' || *p == '#')
			continue;
		if (strchr(p, '\r') != NULL)
			fail_msg(3, "profile: unexpected carriage return");

		char *kw = p;
		while (*p && *p != ' ' && *p != '\t')
			p++;
		if (*p)
			*p++ = '\0';
		while (*p == ' ' || *p == '\t')
			p++;
		if (*p == '\0')
			fail_msg(3, "profile: missing path after keyword");
		if (strlen(p) >= PATH_MAX)
			fail_msg(3, "profile: path too long");
		if (p[0] != '/')
			fail_msg(3, "profile: path must be absolute");

		if (strcmp(kw, "exec") == 0) {
			if (declared_exec)
				fail_msg(3, "profile: duplicate exec line");
			declared_exec = strdup(p);
			if (!declared_exec)
				fail_code(3, "strdup exec");
		} else if (strcmp(kw, "ro") == 0 || strcmp(kw, "rw") == 0) {
			if (rule_count >= WP_MAX_RULES)
				fail_msg(3, "profile: too many rules");
			rules[rule_count].path = strdup(p);
			if (!rules[rule_count].path)
				fail_code(3, "strdup path");
			rules[rule_count].rw = strcmp(kw, "rw") == 0;
			rule_count++;
		} else {
			fail_msg(3, "profile: unknown keyword");
		}
	}

	free(copy);
	if (!declared_exec)
		fail_msg(3, "profile: no exec line");
}

static void add_path_rule(int ruleset_fd, const char *path, uint64_t allowed)
{
	struct stat st;
	if (stat(path, &st) != 0)
		fail_code(6, "stat rule path");
	int pfd = open(path, O_PATH | O_CLOEXEC);
	if (pfd < 0)
		fail_code(6, "open rule path");
	struct landlock_path_beneath_attr attr;
	memset(&attr, 0, sizeof(attr));
	attr.allowed_access = allowed;
	attr.parent_fd = (int64_t)pfd;
	if (syscall(__NR_landlock_add_rule, ruleset_fd, LANDLOCK_RULE_PATH_BENEATH, &attr, 0) != 0)
		fail_code(6, "landlock_add_rule");
	close(pfd);
}

static int apply_landlock(const char *exec_real)
{
	int abi = get_landlock_abi();
	if (abi < 1) {
		fprintf(stderr, "[linux-sandbox-helper] landlock ABI probe failed: abi=%d errno=%d (%s)\n",
			abi, errno, strerror(errno));
		exit(5);
	}
	uint64_t handled = WP_LANDLOCK_V1_FS;
	if (abi >= 2)
		handled |= LANDLOCK_ACCESS_FS_REFER;
	if (abi >= 3)
		handled |= LANDLOCK_ACCESS_FS_TRUNCATE;

	struct {
		uint64_t handled_access_fs;
		uint64_t handled_access_net;
	} attr;
	memset(&attr, 0, sizeof(attr));
	attr.handled_access_fs = handled;
	size_t attr_size = 8;
	if (abi >= 4) {
		attr.handled_access_net = LANDLOCK_ACCESS_NET_BIND_TCP | LANDLOCK_ACCESS_NET_CONNECT_TCP;
		attr_size = 16;
	}
	int ruleset_fd = (int)landlock_create_ruleset(&attr, attr_size, 0);
	if (ruleset_fd < 0)
		fail_code(6, "landlock_create_ruleset");
	if (getenv("FLEETSEEK_LINUX_SANDBOX_DEBUG"))
		fprintf(stderr, "[linux-sandbox-helper] landlock abi=%d handled_fs=0x%llx handled_net=0x%llx\n",
			abi, (unsigned long long)attr.handled_access_fs,
			(unsigned long long)attr.handled_access_net);

	for (int i = 0; i < rule_count; i++) {
		const char *path = rules[i].path;
		struct stat st;
		if (stat(path, &st) != 0)
			fail_code(6, "stat rule path in list");
		uint64_t allowed;
		if (rules[i].rw) {
			allowed = LANDLOCK_ACCESS_FS_READ_FILE | LANDLOCK_ACCESS_FS_WRITE_FILE;
			if (S_ISDIR(st.st_mode))
				allowed |= LANDLOCK_ACCESS_FS_READ_DIR;
		} else if (S_ISDIR(st.st_mode)) {
			allowed = LANDLOCK_ACCESS_FS_READ_FILE | LANDLOCK_ACCESS_FS_READ_DIR |
				LANDLOCK_ACCESS_FS_EXECUTE;
		} else {
			allowed = LANDLOCK_ACCESS_FS_READ_FILE | LANDLOCK_ACCESS_FS_EXECUTE;
		}
		add_path_rule(ruleset_fd, path, allowed);
	}
	/* Belt and braces: the declared exec path is always granted EXECUTE+READ. */
	struct stat exst;
	if (stat(exec_real, &exst) != 0)
		fail_code(6, "stat exec path");
	uint64_t exec_allowed = LANDLOCK_ACCESS_FS_READ_FILE | LANDLOCK_ACCESS_FS_EXECUTE;
	if (S_ISDIR(exst.st_mode))
		exec_allowed |= LANDLOCK_ACCESS_FS_READ_DIR;
	add_path_rule(ruleset_fd, exec_real, exec_allowed);

	if (syscall(__NR_landlock_restrict_self, ruleset_fd, 0) != 0)
		fail_code(6, "landlock_restrict_self");
	close(ruleset_fd);
	return 0;
}

static void build_filter(void)
{
#if defined(__x86_64__)
	const uint32_t expected_arch = AUDIT_ARCH_X86_64;
#elif defined(__aarch64__)
	const uint32_t expected_arch = AUDIT_ARCH_AARCH64;
#else
#error "unsupported architecture for linux-sandbox-helper"
#endif

	emit_stmt(BPF_LD | BPF_W | BPF_ABS, (uint32_t)offsetof(struct seccomp_data, arch));
	emit(BPF_JMP | BPF_JEQ | BPF_K, expected_arch, 1, 0);
	emit_stmt(BPF_RET | BPF_K, WP_ERRNO(EPERM)); /* foreign ABI (e.g. 32-bit compat) */
	emit_stmt(BPF_LD | BPF_W | BPF_ABS, (uint32_t)offsetof(struct seccomp_data, nr));

#if defined(__x86_64__)
	/* x32 ABI syscalls carry bit 30 in the syscall number; reject before the deny list. */
	emit(BPF_JMP | BPF_JSET | BPF_K, 0x40000000U, 0, 1);
	emit_stmt(BPF_RET | BPF_K, WP_ERRNO(ENOSYS));
#endif

	/* socket(domain): deny AF_INET, AF_INET6, AF_NETLINK, AF_UNIX by args[0]. */
	{
		int idx = emit(BPF_JMP | BPF_JEQ | BPF_K, (uint32_t)__NR_socket, 0, 0);
		emit_stmt(BPF_LD | BPF_W | BPF_ABS, (uint32_t)offsetof(struct seccomp_data, args[0]));
		const int domains[] = { AF_INET, AF_INET6, AF_NETLINK, AF_UNIX };
		for (size_t i = 0; i < sizeof(domains) / sizeof(domains[0]); i++) {
			emit(BPF_JMP | BPF_JEQ | BPF_K, (uint32_t)domains[i], 0, 1);
			emit_stmt(BPF_RET | BPF_K, WP_ERRNO(EPERM));
		}
		if (ni - idx - 1 > 255)
			fail_msg(7, "socket block jump overflow");
		insns[idx].jf = (uint8_t)(ni - idx - 1);
	}

	add_deny_nr(__NR_connect, WP_ERRNO(EPERM));
	add_deny_nr(__NR_bind, WP_ERRNO(EPERM));
	add_deny_nr(__NR_listen, WP_ERRNO(EPERM));
	add_deny_nr(__NR_sendto, WP_ERRNO(EPERM));
	add_deny_nr(__NR_sendmsg, WP_ERRNO(EPERM));

#ifdef __NR_fork
	add_deny_nr(__NR_fork, WP_ERRNO(EPERM));
#endif
#ifdef __NR_vfork
	add_deny_nr(__NR_vfork, WP_ERRNO(EPERM));
#endif

	/* clone(): allow iff CLONE_THREAD is set in flags (args[0]); otherwise EPERM. */
	{
		int idx = emit(BPF_JMP | BPF_JEQ | BPF_K, (uint32_t)__NR_clone, 0, 0);
		emit_stmt(BPF_LD | BPF_W | BPF_ABS, (uint32_t)offsetof(struct seccomp_data, args[0]));
		emit(BPF_JMP | BPF_JSET | BPF_K, (uint32_t)CLONE_THREAD, 1, 0);
		emit_stmt(BPF_RET | BPF_K, WP_ERRNO(EPERM));
		insns[idx].jf = (uint8_t)(ni - idx - 1);
	}

#ifdef __NR_clone3
	add_deny_nr(__NR_clone3, WP_ERRNO(ENOSYS));
#endif
#ifdef __NR_io_uring_setup
	add_deny_nr(__NR_io_uring_setup, WP_ERRNO(EPERM));
#endif
#ifdef __NR_io_uring_enter
	add_deny_nr(__NR_io_uring_enter, WP_ERRNO(EPERM));
#endif
#ifdef __NR_io_uring_register
	add_deny_nr(__NR_io_uring_register, WP_ERRNO(EPERM));
#endif

	emit_stmt(BPF_RET | BPF_K, SECCOMP_RET_ALLOW);
}

static void install_seccomp(void)
{
	build_filter();
	struct sock_fprog prog;
	prog.len = (unsigned short)ni;
	prog.filter = insns;
	errno = 0;
	long rc = syscall(__NR_seccomp, SECCOMP_SET_MODE_FILTER, SECCOMP_FILTER_FLAG_TSYNC, &prog);
	if (rc != 0) {
		fprintf(stderr, "[linux-sandbox-helper] seccomp TSYNC failed: rc=%ld errno=%d (%s) ninsns=%d\n",
			rc, errno, strerror(errno), ni);
		exit(7);
	}
	if (getenv("FLEETSEEK_LINUX_SANDBOX_DEBUG"))
		fprintf(stderr, "[linux-sandbox-helper] seccomp TSYNC installed ninsns=%d\n", ni);
}

int main(int argc, char **argv)
{
	if (argc == 2 && strcmp(argv[1], "--abi") == 0) {
		int abi = get_landlock_abi();
		if (abi < 1) {
			printf("landlock_abi=unavailable errno=%d\n", -abi);
			return 1;
		}
		printf("landlock_abi=%d\n", abi);
		return 0;
	}
	if (argc < 3) {
		fprintf(stderr, "usage: %s <profile-text> <exec-realpath> [args...]\n       %s --abi\n", argv[0], argv[0]);
		return 2;
	}

	parse_profile(argv[1]);

	char resolved[PATH_MAX];
	if (!realpath(argv[2], resolved))
		fail_code(8, "realpath exec path");
	if (strcmp(declared_exec, resolved) != 0) {
		fprintf(stderr, "[linux-sandbox-helper] profile exec '%s' != realpath '%s'\n", declared_exec, resolved);
		return 3;
	}
	argv[2] = resolved;

	if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0)
		fail_code(4, "prctl(PR_SET_NO_NEW_PRIVS)");
	if (getenv("FLEETSEEK_LINUX_SANDBOX_DEBUG"))
		fprintf(stderr, "[linux-sandbox-helper] no_new_privs set\n");

	apply_landlock(resolved);
	install_seccomp();

	execvp(argv[2], &argv[2]);
	fail_code(8, "execvp");
	return 8;
}

/* WP-A / #332 / #153 — raw post-filter syscall probe (spike only).
 * Run through linux-sandbox-helper (static binary), so it inherits the exact
 * Landlock + seccomp state of the worker. Emits one JSON object on stdout.
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/seccomp.h>
#include <netinet/in.h>
#include <pthread.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <unistd.h>

static int first = 1;

static void sep(void)
{
	if (!first)
		printf(",\n");
	first = 0;
	printf("  ");
}

static void emit_ok(const char *name, long rc)
{
	sep();
	printf("\"%s\": {\"rc\": %ld, \"errno\": 0, \"name\": \"OK\"}", name, rc);
}

static void emit_err(const char *name, long rc, int err)
{
	sep();
	printf("\"%s\": {\"rc\": %ld, \"errno\": %d, \"name\": \"%s\"}", name, rc, err, strerror(err));
}

static void *thread_fn(void *arg)
{
	(void)arg;
	return (void *)0x1234;
}

int main(void)
{
	int e, fd, sv[2] = { -1, -1 };
	long r;
	char buf[4096];
	const char *root = getenv("WP_A_ROOT");
	char read_path[4096], write_path[4096];

	setvbuf(stdout, NULL, _IONBF, 0);
	if (!root || !*root) root = "/work";
	snprintf(read_path, sizeof(read_path), "%s/src/pac-eval-worker.js", root);
	snprintf(write_path, sizeof(write_path), "%s/.wp-a-raw-escape.txt", root);

	printf("{\n");

	/* allowed read (inside Landlock surface) */
	fd = open(read_path, O_RDONLY);
	if (fd >= 0) { emit_ok("open_allowed_read", fd); close(fd); }
	else emit_err("open_allowed_read", fd, errno);

	/* writes: must be denied by Landlock with EACCES */
	fd = open("/tmp/wp-a-raw-escape.txt", O_WRONLY | O_CREAT | O_TRUNC, 0644);
	if (fd >= 0) { emit_ok("open_write_tmp_UNEXPECTED", fd); close(fd); unlink("/tmp/wp-a-raw-escape.txt"); }
	else emit_err("open_write_tmp", fd, errno);

	fd = open(write_path, O_WRONLY | O_CREAT | O_TRUNC, 0644);
	if (fd >= 0) { emit_ok("open_write_repo_UNEXPECTED", fd); close(fd); unlink(write_path); }
	else emit_err("open_write_repo", fd, errno);

	/* socket() by domain: must be EPERM (seccomp). */
	fd = socket(AF_INET, SOCK_STREAM, 0);
	if (fd >= 0) { emit_ok("socket_AF_INET_UNEXPECTED", fd); close(fd); } else emit_err("socket_AF_INET", fd, errno);

	fd = socket(AF_INET6, SOCK_STREAM, 0);
	if (fd >= 0) { emit_ok("socket_AF_INET6_UNEXPECTED", fd); close(fd); } else emit_err("socket_AF_INET6", fd, errno);

	fd = socket(AF_NETLINK, SOCK_RAW, 2 /* NETLINK_USERSOCK */);
	if (fd >= 0) { emit_ok("socket_AF_NETLINK_UNEXPECTED", fd); close(fd); } else emit_err("socket_AF_NETLINK", fd, errno);

	fd = socket(AF_UNIX, SOCK_STREAM, 0);
	if (fd >= 0) { emit_ok("socket_AF_UNIX_UNEXPECTED", fd); close(fd); } else emit_err("socket_AF_UNIX", fd, errno);

	/* socketpair is NOT in the OSB-005 deny list; record residual. */
	e = 0; r = socketpair(AF_UNIX, SOCK_STREAM, 0, sv);
	if (r < 0) e = errno;
	if (r == 0) emit_ok("socketpair_AF_UNIX", r); else emit_err("socketpair_AF_UNIX", r, e);

	/* connect/bind/listen: must be EPERM even on an allowed pre-existing socketpair fd. */
	if (sv[0] >= 0) {
		struct sockaddr_un su;
		memset(&su, 0, sizeof(su));
		su.sun_family = AF_UNIX;
		strcpy(su.sun_path, "/tmp/wp-a-raw.sock");

		e = 0; r = connect(sv[0], (struct sockaddr *)&su, sizeof(su));
		if (r < 0) e = errno;
		emit_err("connect_on_socketpair_fd", r, e);

		e = 0; r = bind(sv[0], (struct sockaddr *)&su, sizeof(su));
		if (r < 0) e = errno;
		emit_err("bind_on_socketpair_fd", r, e);

		e = 0; r = listen(sv[0], 1);
		if (r < 0) e = errno;
		emit_err("listen_on_socketpair_fd", r, e);

		e = 0; r = sendto(sv[0], "hi", 2, 0, NULL, 0);
		if (r < 0) e = errno;
		emit_err("sendto_on_socketpair_fd", r, e);

		struct iovec iov = { .iov_base = "hi", .iov_len = 2 };
		struct msghdr mh;
		memset(&mh, 0, sizeof(mh));
		mh.msg_iov = &iov;
		mh.msg_iovlen = 1;
		e = 0; r = sendmsg(sv[0], &mh, 0);
		if (r < 0) e = errno;
		emit_err("sendmsg_on_socketpair_fd", r, e);

		/* plain write/read on the inherited fd must still work (OSB-003 同义). */
		e = 0; r = write(sv[0], "hi", 2);
		if (r < 0) e = errno;
		if (r == 2) emit_ok("write_on_socketpair_fd", r); else emit_err("write_on_socketpair_fd", r, e);
		e = 0; r = read(sv[1], buf, sizeof(buf));
		if (r < 0) e = errno;
		if (r == 2) emit_ok("read_on_socketpair_fd", r); else emit_err("read_on_socketpair_fd", r, e);
	}

	/* process creation: must be EPERM; clone3 must be ENOSYS. */
	e = 0; r = fork();
	if (r == 0) _exit(0);
	if (r > 0) waitpid((pid_t)r, NULL, 0); else e = errno;
	if (r > 0) emit_ok("fork_UNEXPECTED", r); else emit_err("fork", r, e);

	e = 0; r = syscall(__NR_clone, (unsigned long)SIGCHLD, NULL, NULL, NULL, 0);
	if (r == 0) _exit(0);
	if (r > 0) waitpid((pid_t)r, NULL, 0); else e = errno;
	if (r > 0) emit_ok("clone_without_CLONE_THREAD_UNEXPECTED", r); else emit_err("clone_without_CLONE_THREAD", r, e);

	e = 0; r = syscall(__NR_clone3, NULL, 0);
	if (r < 0) e = errno;
	emit_err("clone3", r, e);

	/* pthread_create must succeed via clone3->ENOSYS->clone(CLONE_THREAD). */
	pthread_t th;
	int pr = pthread_create(&th, NULL, thread_fn, NULL);
	if (pr == 0) pthread_join(th, NULL);
	if (pr == 0) emit_ok("pthread_create", 0); else emit_err("pthread_create", pr, pr);

	/* io_uring entries: must be EPERM (Docker's own seccomp may already return EPERM). */
	r = syscall(__NR_io_uring_setup, 0, NULL);
	if (r < 0) emit_err("io_uring_setup", r, errno); else emit_ok("io_uring_setup_UNEXPECTED", r);
	r = syscall(__NR_io_uring_enter, -1, 0, 0, 0, NULL);
	if (r < 0) emit_err("io_uring_enter", r, errno); else emit_ok("io_uring_enter_UNEXPECTED", r);
	r = syscall(__NR_io_uring_register, -1, 0, NULL, 0);
	if (r < 0) emit_err("io_uring_register", r, errno); else emit_ok("io_uring_register_UNEXPECTED", r);

	/* state markers */
	FILE *f = fopen("/proc/self/status", "re");
	if (f) {
		char seccomp_line[128] = "";
		char nnp_line[128] = "";
		while (fgets(buf, sizeof(buf), f)) {
			if (strncmp(buf, "Seccomp:", 8) == 0 || strncmp(buf, "Seccomp_filters:", 16) == 0)
				strncat(seccomp_line, buf, sizeof(seccomp_line) - strlen(seccomp_line) - 1);
			if (strncmp(buf, "NoNewPrivs:", 11) == 0)
				strncat(nnp_line, buf, sizeof(nnp_line) - strlen(nnp_line) - 1);
		}
		fclose(f);
		for (char *q = seccomp_line; *q; q++) if (*q == '\n' || *q == '\t' || *q == '\r') *q = ' ';
		for (char *q = nnp_line; *q; q++) if (*q == '\n' || *q == '\t' || *q == '\r') *q = ' ';
		sep();
		printf("\"status\": {\"seccomp\": \"%s\", \"no_new_privs\": \"%s\"}", seccomp_line, nnp_line);
	}
	sep();
	printf("\"no_new_privs_get\": %d", prctl(PR_GET_NO_NEW_PRIVS, 0, 0, 0, 0));
	printf("\n}\n");
	return 0;
}

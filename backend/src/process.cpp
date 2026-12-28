#include "checkit.hpp"
#include <cstdlib>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <sys/prctl.h>
#include <sys/wait.h>
#include <unistd.h>

namespace checkit {
namespace {
struct Pipe {
  int fd[2];
  Pipe() {
    if (pipe2(fd, O_CLOEXEC) != 0)
      throw std::runtime_error("Cannot open worker pipe");
  }
  void parent() {
    close(fd[1]);
    fd[1] = -1;
  }
  ~Pipe() {
    close(fd[0]);
    if (fd[1] >= 0)
      close(fd[1]);
  }
};
std::vector<std::string> environment(bool adapter) {
  std::vector<std::string> values{"LANG=C.UTF-8"};
  auto pass = [&](const char *name) {
    if (const char *value = getenv(name))
      values.emplace_back(std::string(name) + "=" + value);
  };
  for (auto key : {"PATH", "HOME", "PLAYWRIGHT_BROWSERS_PATH"})
    pass(key);
  if (adapter) {
    for (auto key : {"http_proxy", "https_proxy", "no_proxy", "HTTP_PROXY",
                     "HTTPS_PROXY", "NO_PROXY", "SSL_CERT_FILE", "SSL_CERT_DIR",
                     "DOCKER_CONFIG", "XDG_RUNTIME_DIR"})
      pass(key);
  }
  return values;
}
std::vector<char *> pointers(std::vector<std::string> &values) {
  std::vector<char *> result;
  for (auto &s : values)
    result.push_back(s.data());
  result.push_back(nullptr);
  return result;
}
} // namespace

void supervise(const Command &cmd, const std::atomic_bool &cancel,
               const std::function<void(const std::string &)> &line) {
  Pipe out, err;
  auto args = cmd.args;
  auto env = environment(cmd.adapter);
  if (cmd.args.size() == 3 && cmd.args[1] == "runners/run.mjs") {
    auto dir = fs::path(cmd.args[2]).parent_path();
    env.push_back("TMPDIR=" + dir.string());
  }
  auto argv = pointers(args), envp = pointers(env);
  const pid_t parent = getpid();
  pid_t pid = fork();
  if (pid < 0)
    throw std::runtime_error("Cannot launch worker");
  if (pid == 0) {
    if (setpgid(0, 0) || prctl(PR_SET_PDEATHSIG, SIGKILL) ||
        getppid() != parent || dup2(out.fd[1], STDOUT_FILENO) < 0 ||
        dup2(err.fd[1], STDERR_FILENO) < 0)
      _exit(126);
    int in = open("/dev/null", O_RDONLY);
    if (in < 0 || dup2(in, STDIN_FILENO) < 0)
      _exit(126);
    close_range(3, ~0U, 0);
    execvpe(argv[0], argv.data(), envp.data());
    _exit(127);
  }
  setpgid(pid, pid);
  out.parent();
  err.parent();
  pollfd pipes[2] = {{out.fd[0], POLLIN, 0}, {err.fd[0], POLLIN, 0}};
  std::string pending, diagnostics;
  size_t total = 0;
  auto deadline = Clock::now() + cmd.timeout;
  std::exception_ptr failure;
  int status = 0;
  bool exited = false;
  // Drain both pipes even on failure so a terminating adapter can run cleanup.
  while (true) {
    try {
      if (!failure && cancel.load())
        throw std::runtime_error("Cancelled");
      if (!failure && Clock::now() >= deadline)
        throw std::runtime_error("Worker deadline exceeded");
      if (failure && Clock::now() >= deadline) {
        kill(-pid, SIGKILL);
        break;
      }
      if (poll(pipes, 2, 50) < 0 && errno != EINTR)
        throw std::runtime_error("Worker poll failed");
      for (int i = 0; i < 2; ++i) {
        if (!pipes[i].revents)
          continue;
        char buf[16384];
        auto n = ::read(pipes[i].fd, buf, sizeof(buf));
        if (n < 0 && errno == EINTR)
          continue;
        if (n <= 0) {
          pipes[i].fd = -1;
          continue;
        }
        if (failure)
          continue;
        total += n;
        if (total > 8 * 1024 * 1024)
          throw std::runtime_error("Evidence exceeded 8 MiB");
        if (i) {
          diagnostics.append(buf,
                             std::min<size_t>(n, 2048 - diagnostics.size()));
          continue;
        }
        pending.append(buf, n);
        for (auto pos = pending.find('\n'); pos != std::string::npos;
             pos = pending.find('\n')) {
          line(pending.substr(0, pos));
          pending.erase(0, pos + 1);
        }
      }
      if (pipes[0].fd < 0 && pipes[1].fd < 0) {
        auto child = waitpid(pid, &status, WNOHANG);
        if (child == pid) {
          exited = true;
          break;
        }
        if (child < 0 && errno != EINTR)
          throw std::runtime_error("Worker disappeared");
      }
    } catch (...) {
      if (!failure) {
        failure = std::current_exception();
        kill(-pid, SIGTERM);
        deadline = Clock::now() + (cmd.adapter ? 6s : 2s);
      }
    }
  }
  if (!exited)
    while (waitpid(pid, &status, 0) < 0 && errno == EINTR) {
    }
  if (failure)
    std::rethrow_exception(failure);
  if (!WIFEXITED(status))
    throw std::runtime_error("Worker terminated by signal");
  if (WEXITSTATUS(status) == 127)
    throw std::runtime_error("Worker executable unavailable on PATH");
  if (WEXITSTATUS(status) != 0)
    throw std::runtime_error(diagnostics.empty()
                                 ? "Worker failed without diagnostics"
                                 : diagnostics);
  if (!pending.empty())
    throw std::runtime_error("Truncated worker output");
}
} // namespace checkit

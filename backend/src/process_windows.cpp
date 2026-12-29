#include "checkit.hpp"
#include <windows.h>
#include <algorithm>
#include <exception>
#include <stdexcept>
#include <string_view>

namespace checkit {
namespace {
[[noreturn]] void failed(const char *operation) {
  const auto code = GetLastError();
  throw std::runtime_error(std::string(operation) + " failed (Windows error " +
                           std::to_string(code) + ")");
}

struct Handle {
  HANDLE value;
  explicit Handle(HANDLE handle = nullptr) : value(handle) {}
  Handle(const Handle &) = delete;
  Handle &operator=(const Handle &) = delete;
  ~Handle() { close(); }
  void close() {
    if (value && value != INVALID_HANDLE_VALUE)
      CloseHandle(value);
    value = nullptr;
  }
};

struct Pipe {
  Handle reader, writer;
  explicit Pipe(SECURITY_ATTRIBUTES &security) {
    if (!CreatePipe(&reader.value, &writer.value, &security, 65536) ||
        !SetHandleInformation(reader.value, HANDLE_FLAG_INHERIT, 0))
      failed("Creating worker pipe");
  }
};

struct Attributes {
  std::vector<unsigned char> storage;
  LPPROC_THREAD_ATTRIBUTE_LIST list;
  Attributes() {
    SIZE_T bytes = 0;
    InitializeProcThreadAttributeList(nullptr, 2, 0, &bytes);
    if (!bytes)
      failed("Sizing process attributes");
    storage.resize(bytes);
    list = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(storage.data());
    if (!InitializeProcThreadAttributeList(list, 2, 0, &bytes))
      failed("Initializing process attributes");
  }
  Attributes(const Attributes &) = delete;
  Attributes &operator=(const Attributes &) = delete;
  ~Attributes() { DeleteProcThreadAttributeList(list); }
  void add(DWORD_PTR key, void *data, SIZE_T bytes) {
    if (!UpdateProcThreadAttribute(list, 0, key, data, bytes, nullptr, nullptr))
      failed("Setting process attributes");
  }
};

std::wstring variable(const wchar_t *name) {
  std::wstring value(32768, L'\0');
  auto length = GetEnvironmentVariableW(name, value.data(),
                                        static_cast<DWORD>(value.size()));
  if (length >= value.size())
    throw std::runtime_error("Worker environment entry too long");
  value.resize(length);
  return value;
}

fs::path node_executable() {
  std::wstring module(32768, L'\0');
  auto size = GetModuleFileNameW(nullptr, module.data(),
                                 static_cast<DWORD>(module.size()));
  if (!size || size >= module.size())
    failed("Resolving CheckIT executable");
  module.resize(size);
  auto bundled = fs::path(module).parent_path() / L"node.exe";
  if (fs::is_regular_file(bundled))
    return bundled;

  // Avoid the implicit working-directory lookup of a bare CreateProcess name.
  const auto path = variable(L"PATH");
  std::wstring_view entries(path);
  while (!entries.empty()) {
    auto end = entries.find(L';');
    auto entry = entries.substr(0, end);
    if (entry.size() >= 2 && entry.front() == L'"' && entry.back() == L'"')
      entry = entry.substr(1, entry.size() - 2);
    const fs::path directory(entry);
    std::error_code error;
    if (directory.is_absolute() &&
        fs::is_regular_file(directory / L"node.exe", error))
      return directory / L"node.exe";
    if (end == entries.npos)
      break;
    entries.remove_prefix(end + 1);
  }
  throw std::runtime_error("Install node.exe beside CheckIT or on PATH");
}

std::wstring wide(const std::string &arg) {
  if (arg.size() >= 32767 || arg.find('\0') != arg.npos)
    throw std::runtime_error("Invalid worker argument");
  if (arg.empty())
    return {};
  std::wstring result(arg.size(), L'\0');
  auto size = static_cast<int>(arg.size());
  auto count = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, arg.data(),
                                   size, result.data(), size);
  if (!count)
    failed("Decoding UTF-8 worker argument");
  result.resize(count);
  return result;
}

// Windows CRT parsing doubles backslashes before a closing quote and uses
// an odd number before a literal quote. Never pass the command through a shell.
void argument(std::wstring &command, const std::wstring &arg) {
  if (!command.empty())
    command += L' ';
  command += L'"';
  size_t slashes = 0;
  for (auto ch : arg) {
    if (ch == L'\\') {
      ++slashes;
      continue;
    }
    command.append(ch == L'"' ? 2 * slashes + 1 : slashes, L'\\');
    command += ch;
    slashes = 0;
  }
  command.append(2 * slashes, L'\\');
  command += L'"';
  if (command.size() >= 32767)
    throw std::runtime_error("Worker command line too long");
}

std::wstring environment(const Command &cmd, const fs::path &node) {
  std::wstring block;
  auto set = [&](const wchar_t *key, const std::wstring &value) {
    if (!value.empty()) {
      block.append(key).append(L"=").append(value);
      block += L'\0';
    }
  };
  auto root = variable(L"SystemRoot");
  if (root.empty())
    throw std::runtime_error("Missing Windows system directory");
  auto temp = cmd.args.size() == 3 && cmd.args[1] == "runners/run.mjs"
                  ? fs::path(wide(cmd.args[2])).parent_path().wstring()
                  : variable(L"TEMP");
  // Sorted Unicode environment block. Do not forward NODE_OPTIONS, credentials,
  // proxy settings or unrelated toolchains to the worker.
  set(L"APPDATA", variable(L"APPDATA"));
  set(L"LOCALAPPDATA", variable(L"LOCALAPPDATA"));
  set(L"PATH", node.parent_path().wstring() + L";" + root + L"\\System32;" + root);
  set(L"PLAYWRIGHT_BROWSERS_PATH", variable(L"PLAYWRIGHT_BROWSERS_PATH"));
  set(L"SystemRoot", root);
  set(L"TEMP", temp);
  set(L"TMP", temp);
  set(L"TMPDIR", temp);
  set(L"USERPROFILE", variable(L"USERPROFILE"));
  set(L"WINDIR", root);
  block += L'\0';
  return block;
}

struct Output {
  size_t total = 0;
  std::string pending, diagnostics;
  const std::function<void(const std::string &)> &line;

  // The supervisor is the only reader. Read only available bytes, alternating
  // between streams so a busy worker cannot starve cancellation or stderr.
  bool drain(HANDLE pipe, bool diagnostic) {
    DWORD available = 0;
    if (!PeekNamedPipe(pipe, nullptr, 0, nullptr, &available, nullptr)) {
      if (GetLastError() == ERROR_BROKEN_PIPE)
        return false;
      failed("Inspecting worker pipe");
    }
    if (!available)
      return false;
    char buffer[16384];
    DWORD n = 0;
    if (!ReadFile(pipe, buffer, std::min<DWORD>(available, sizeof buffer), &n,
                  nullptr))
      failed("Reading worker pipe");
    total += n;
    if (total > 8 * 1024 * 1024)
      throw std::runtime_error("Evidence exceeded 8 MiB");
    if (diagnostic) {
      diagnostics.append(buffer, std::min<size_t>(n, 2048 - diagnostics.size()));
    } else {
      std::string_view bytes(buffer, n);
      while (!bytes.empty()) {
        auto pos = bytes.find('\n');
        pending.append(bytes.substr(0, pos));
        if (pos == bytes.npos)
          break;
        if (pending.ends_with('\r'))
          pending.pop_back();
        line(pending);
        pending.clear();
        bytes.remove_prefix(pos + 1);
      }
    }
    return n != 0;
  }
};

// Wait for descendant file handles to be released before deleting job inputs.
// Closing the sole job handle also terminates the tree on a controller crash.
void stop_tree(HANDLE job) {
  auto deadline = Clock::now() + 5s;
  bool terminating = false;
  for (;;) {
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION info{};
    if (!QueryInformationJobObject(job, JobObjectBasicAccountingInformation,
                                   &info, sizeof info, nullptr))
      failed("Querying worker job");
    if (!info.ActiveProcesses)
      return;
    if (!terminating && !TerminateJobObject(job, 1))
      failed("Terminating worker job");
    terminating = true;
    if (Clock::now() >= deadline)
      throw std::runtime_error("Worker shutdown timed out");
    Sleep(10);
  }
}
} // namespace

void supervise(const Command &cmd, const std::atomic_bool &cancel,
               const std::function<void(const std::string &)> &line) {
  if (cmd.adapter || cmd.args.empty() ||
      (cmd.args.front() != "node" && cmd.args.front() != "node.exe"))
    throw std::runtime_error("Windows supports only the bundled Node runner");
  if (cancel.load())
    throw std::runtime_error("Cancelled");
  const auto node = node_executable();
  std::wstring command;
  argument(command, node.native());
  for (size_t i = 1; i < cmd.args.size(); ++i)
    argument(command, wide(cmd.args[i]));
  auto env = environment(cmd, node);

  Handle job(CreateJobObjectW(nullptr, nullptr));
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
  limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  if (!job.value ||
      !SetInformationJobObject(job.value, JobObjectExtendedLimitInformation,
                               &limits, sizeof limits))
    failed("Creating worker job");

  SECURITY_ATTRIBUTES security{sizeof security, nullptr, TRUE};
  Pipe out(security), err(security);
  Handle input(CreateFileW(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE,
                           &security, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr));
  if (input.value == INVALID_HANDLE_VALUE)
    failed("Opening worker input");
  HANDLE streams[]{input.value, out.writer.value, err.writer.value};
  Attributes attributes;
  attributes.add(PROC_THREAD_ATTRIBUTE_HANDLE_LIST, streams, sizeof streams);
  // Assign at process creation. Even a controller crash before the first
  // instruction cannot leave an unassigned suspended child behind.
  attributes.add(PROC_THREAD_ATTRIBUTE_JOB_LIST, &job.value, sizeof job.value);
  STARTUPINFOEXW start{};
  start.StartupInfo.cb = sizeof start;
  start.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
  start.StartupInfo.hStdInput = streams[0];
  start.StartupInfo.hStdOutput = streams[1];
  start.StartupInfo.hStdError = streams[2];
  start.lpAttributeList = attributes.list;
  PROCESS_INFORMATION info{};
  constexpr DWORD flags = CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT |
                          EXTENDED_STARTUPINFO_PRESENT;
  if (!CreateProcessW(node.c_str(), command.data(), nullptr, nullptr, TRUE,
                      flags, env.data(), nullptr, &start.StartupInfo, &info))
    failed("Starting Node worker");
  Handle process(info.hProcess), thread(info.hThread);
  out.writer.close();
  err.writer.close();
  input.close();

  const auto deadline = Clock::now() + cmd.timeout;
  Output output{0, {}, {}, line};
  auto drain = [&] {
    if (cancel.load())
      throw std::runtime_error("Cancelled");
    if (Clock::now() >= deadline)
      throw std::runtime_error("Worker deadline exceeded");
    const bool data = output.drain(out.reader.value, false);
    return output.drain(err.reader.value, true) || data;
  };

  std::exception_ptr failure;
  try {
    while (true) {
      DWORD state = WaitForSingleObject(process.value, drain() ? 0 : 10);
      if (state == WAIT_OBJECT_0)
        break;
      if (state != WAIT_TIMEOUT)
        failed("Waiting for Node worker");
    }
  } catch (...) {
    failure = std::current_exception();
  }
  stop_tree(job.value);
  if (failure)
    std::rethrow_exception(failure);
  while (drain()) {
  }
  DWORD status = 0;
  if (!GetExitCodeProcess(process.value, &status))
    failed("Reading worker exit status");
  if (status) {
    if (output.diagnostics.empty())
      output.diagnostics = "Worker exited with code " + std::to_string(status);
    throw std::runtime_error(output.diagnostics);
  }
  if (!output.pending.empty())
    throw std::runtime_error("Truncated worker output");
}
} // namespace checkit

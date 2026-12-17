// Hameau: opens a mission session in a new, visible console window (Windows only). MI-7, PLIC-27.
// docs/spec/missions-launch-matrix.md, section 6.
//
// Why a helper: the Hameau service runs under `conhost --headless`, and Node can neither ask for a new
// console (CREATE_NEW_CONSOLE) nor for a shown window (SW_SHOWNORMAL). This program does only that:
//
//   hameau-launch.exe v1 <b64 exe> <b64 cwd> <env count> <b64 NAME=VALUE>... <b64 arg>...
//
// - Every value is base64 (UTF-8): nothing to quote, nothing a console host could expand.
// - The program is an absolute path to an existing regular `.exe` (CreateProcessW would hand a .cmd or a
//   .bat to cmd.exe). No shell, no PATH lookup: lpApplicationName is that path.
// - The environment is exactly the one given (no inheritance), the working folder too.
// - The command line is rebuilt from the vector with the MSVC rules, the ones the tools parse it with.
// - The new process gets its own console (CREATE_NEW_CONSOLE), shown normally, no handle inherited, and
//   leaves the service's job when the job allows it, so that a restart of Hameau should not end a session
//   (not proved: the proof covers the launch, not a restart of the service).
//
// Output (one line each, on stdout): `started <pid>`, then `exit <code>` when the session ends; or
// `error <reason> <win32 code>` and exit code 2. Compiled on the machine by the C# compiler that ships with
// Windows (.NET Framework 4), from this file only (server/windows-launch.ts). C# 5: no newer syntax.

using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

static class HameauLaunch
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO
    {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2;
        public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct PROCESS_INFORMATION
    {
        public IntPtr hProcess, hThread;
        public int dwProcessId, dwThreadId;
    }

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern bool CreateProcessW(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint WaitForSingleObject(IntPtr h, uint ms);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetExitCodeProcess(IntPtr h, out uint code);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr h);

    const uint CREATE_NEW_CONSOLE = 0x00000010;
    const uint CREATE_UNICODE_ENVIRONMENT = 0x00000400;
    const uint CREATE_DEFAULT_ERROR_MODE = 0x04000000;
    const uint CREATE_BREAKAWAY_FROM_JOB = 0x01000000;
    const int STARTF_USESHOWWINDOW = 0x00000001;
    const short SW_SHOWNORMAL = 1;
    const int ERROR_ACCESS_DENIED = 5;

    static int Fail(string reason, int code)
    {
        Console.Out.WriteLine("error " + reason + " " + code);
        Console.Out.Flush();
        return 2;
    }

    static string Decode(string b64)
    {
        // Strict UTF-8: a value that isn't valid text is refused, never replaced.
        return new UTF8Encoding(false, true).GetString(Convert.FromBase64String(b64));
    }

    /// <summary>MSVC rules (CommandLineToArgvW, the C runtime, Rust's std): what each tool parses back.</summary>
    static void Quote(StringBuilder sb, string a)
    {
        if (a.Length > 0 && a.IndexOfAny(new[] { ' ', '\t', '\n', '\v', '"' }) < 0)
        {
            sb.Append(a);
            return;
        }
        sb.Append('"');
        int backslashes = 0;
        foreach (char c in a)
        {
            if (c == '\\')
            {
                backslashes++;
                continue;
            }
            if (c == '"') sb.Append('\\', backslashes * 2 + 1);
            else sb.Append('\\', backslashes);
            sb.Append(c);
            backslashes = 0;
        }
        sb.Append('\\', backslashes * 2);
        sb.Append('"');
    }

    static int Main(string[] argv)
    {
        string exe, cwd;
        var env = new List<string>();
        var args = new List<string>();
        try
        {
            if (argv.Length < 4 || argv[0] != "v1") return Fail("usage", 0);
            exe = Decode(argv[1]);
            cwd = Decode(argv[2]);
            int n = int.Parse(argv[3], System.Globalization.CultureInfo.InvariantCulture);
            if (n < 0 || 4 + n > argv.Length) return Fail("usage", 0);
            for (int i = 0; i < n; i++) env.Add(Decode(argv[4 + i]));
            for (int i = 4 + n; i < argv.Length; i++) args.Add(Decode(argv[i]));
        }
        catch (Exception)
        {
            return Fail("usage", 0);
        }

        // The program: absolute, a regular .exe that exists, no quote in its path.
        if (exe.IndexOf('"') >= 0 || exe.IndexOf('\0') >= 0 || !Path.IsPathRooted(exe) || exe.StartsWith("\\\\", StringComparison.Ordinal) || !string.Equals(Path.GetFullPath(exe), exe, StringComparison.Ordinal)) return Fail("program", 0);
        if (!exe.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) || !File.Exists(exe)) return Fail("program", 0);
        if ((File.GetAttributes(exe) & (FileAttributes.Directory | FileAttributes.ReparsePoint)) != 0) return Fail("program", 0);
        if (cwd.IndexOf('\0') >= 0 || !Path.IsPathRooted(cwd) || !Directory.Exists(cwd)) return Fail("cwd", 0);
        foreach (string a in args) if (a.IndexOf('\0') >= 0) return Fail("argument", 0);

        // NAME=VALUE pairs, sorted as Windows expects, each name once.
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (string e in env)
        {
            int eq = e.IndexOf('=');
            if (eq <= 0 || e.IndexOf('\0') >= 0 || !seen.Add(e.Substring(0, eq))) return Fail("environment", 0);
        }
        env.Sort(delegate (string x, string y) { return string.Compare(x.Substring(0, x.IndexOf('=')), y.Substring(0, y.IndexOf('=')), StringComparison.OrdinalIgnoreCase); });
        var block = new StringBuilder();
        foreach (string e in env) block.Append(e).Append('\0');
        if (env.Count == 0) block.Append('\0');
        block.Append('\0');

        var cmd = new StringBuilder();
        cmd.Append('"').Append(exe).Append('"');
        foreach (string a in args)
        {
            cmd.Append(' ');
            Quote(cmd, a);
        }
        if (cmd.Length >= 32767) return Fail("length", 0);

        var si = new STARTUPINFO();
        si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
        si.dwFlags = STARTF_USESHOWWINDOW;
        si.wShowWindow = SW_SHOWNORMAL;
        PROCESS_INFORMATION pi;
        IntPtr envPtr = Marshal.StringToHGlobalUni(block.ToString());
        try
        {
            uint flags = CREATE_NEW_CONSOLE | CREATE_UNICODE_ENVIRONMENT | CREATE_DEFAULT_ERROR_MODE;
            bool ok = CreateProcessW(exe, new StringBuilder(cmd.ToString()), IntPtr.Zero, IntPtr.Zero, false, flags | CREATE_BREAKAWAY_FROM_JOB, envPtr, cwd, ref si, out pi);
            // A job that doesn't allow breaking away: the session stays in it.
            if (!ok && Marshal.GetLastWin32Error() == ERROR_ACCESS_DENIED) ok = CreateProcessW(exe, new StringBuilder(cmd.ToString()), IntPtr.Zero, IntPtr.Zero, false, flags, envPtr, cwd, ref si, out pi);
            if (!ok) return Fail("create", Marshal.GetLastWin32Error());
        }
        finally
        {
            Marshal.FreeHGlobal(envPtr);
        }
        CloseHandle(pi.hThread);
        Console.Out.WriteLine("started " + pi.dwProcessId);
        Console.Out.Flush();
        WaitForSingleObject(pi.hProcess, 0xFFFFFFFF);
        uint code;
        GetExitCodeProcess(pi.hProcess, out code);
        CloseHandle(pi.hProcess);
        try
        {
            Console.Out.WriteLine("exit " + code);
            Console.Out.Flush();
        }
        catch (Exception)
        {
            // Hameau restarted meanwhile: nobody reads any more.
        }
        return 0;
    }
}

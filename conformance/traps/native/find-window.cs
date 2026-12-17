// Proof helper (conformance/traps/visible-launch.ts), never shipped in a launch path: lists the top-level windows
// whose title holds a marker, and whether a person can see them (visible, not minimised, not cloaked, on screen).
// One JSON object per line. Every top-level window is looked at: a console hosted by Windows Terminal belongs to
// WindowsTerminal.exe, not to the session's process.
//
//   find-window.exe <marker>

using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

static class FindWindow
{
    delegate bool EnumProc(IntPtr hwnd, IntPtr lp);

    [StructLayout(LayoutKind.Sequential)]
    struct RECT { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr lp);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int v, int size);

    static string J(string s)
    {
        var sb = new StringBuilder("\"");
        foreach (char c in s)
        {
            if (c == '"' || c == '\\') sb.Append('\\').Append(c);
            else if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
            else sb.Append(c);
        }
        return sb.Append('"').ToString();
    }

    static int Main(string[] argv)
    {
        string marker = argv.Length > 0 ? argv[0] : "";
        if (marker.Length < 8) return 2;
        EnumWindows(delegate (IntPtr h, IntPtr lp)
        {
            var t = new StringBuilder(1024);
            GetWindowTextW(h, t, t.Capacity);
            if (t.ToString().IndexOf(marker, StringComparison.Ordinal) < 0) return true;
            var c = new StringBuilder(256);
            GetClassNameW(h, c, c.Capacity);
            uint pid;
            GetWindowThreadProcessId(h, out pid);
            string name = "?";
            try { name = Process.GetProcessById((int)pid).ProcessName; } catch (Exception) { }
            int cloaked = 0;
            DwmGetWindowAttribute(h, 14 /* DWMWA_CLOAKED */, out cloaked, 4);
            RECT r;
            GetWindowRect(h, out r);
            Console.WriteLine("{\"process\":" + J(name) + ",\"class\":" + J(c.ToString()) + ",\"title\":" + J(t.ToString()) +
                ",\"visible\":" + (IsWindowVisible(h) ? "true" : "false") + ",\"minimised\":" + (IsIconic(h) ? "true" : "false") +
                ",\"cloaked\":" + (cloaked != 0 ? "true" : "false") + ",\"width\":" + (r.Right - r.Left) + ",\"height\":" + (r.Bottom - r.Top) + "}");
            return true;
        }, IntPtr.Zero);
        return 0;
    }
}

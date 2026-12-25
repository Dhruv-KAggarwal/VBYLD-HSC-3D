// unthrottle.exe <pid>
//
// Opts one process out of Windows power throttling (EcoQoS). See
// lib/unthrottle.mjs for why this exists and what it is worth. Node exposes
// process priority but not SetProcessInformation, and priority alone was
// measured not to help. Built by tools/build-native.mjs.
using System;
using System.Runtime.InteropServices;

static class Unthrottle
{
    [StructLayout(LayoutKind.Sequential)]
    struct State { public uint Version, ControlMask, StateMask; }

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetProcessInformation(IntPtr process, int infoClass, ref State info, uint size);

    static int Main(string[] args)
    {
        uint pid;
        if (args.Length != 1 || !uint.TryParse(args[0], out pid)) return 2;
        IntPtr process = OpenProcess(0x0200 /* PROCESS_SET_INFORMATION */, false, pid);
        if (process == IntPtr.Zero) return 3;
        // Control the EXECUTION_SPEED policy (bit 0) and set it to off.
        State state = new State { Version = 1, ControlMask = 1, StateMask = 0 };
        return SetProcessInformation(process, 4 /* ProcessPowerThrottling */, ref state, (uint)Marshal.SizeOf(state)) ? 0 : 1;
    }
}

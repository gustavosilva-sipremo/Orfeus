using System;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;

public static class OrfeusAudio
{
    const BindingFlags GetProp = BindingFlags.GetProperty | BindingFlags.Public | BindingFlags.Instance;
    const BindingFlags SetProp = BindingFlags.SetProperty | BindingFlags.Public | BindingFlags.Instance;
    const BindingFlags Call = BindingFlags.InvokeMethod | BindingFlags.Public | BindingFlags.Instance;

    [DllImport("shlwapi.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
    static extern int SHCreateStreamOnFileEx(
        string pszFile,
        uint grfMode,
        uint dwAttributes,
        bool fCreate,
        IntPtr pstmTemplate,
        out IStream ppstm);

    public static void Burn(string device, string eraseFlag, string manifestPath)
    {
        try
        {
            Run(device, eraseFlag, manifestPath);
        }
        catch (Exception ex)
        {
            throw new InvalidOperationException(DeepMessage(ex));
        }
    }

    static void Run(string device, string eraseFlag, string manifestPath)
    {
        bool erase = eraseFlag == "1";
        string[] files = File.ReadAllLines(manifestPath);
        int tracks = 0;
        foreach (string file in files)
        {
            if (file.Length > 0) tracks++;
        }
        if (tracks == 0) throw new InvalidOperationException("No audio tracks to write.");

        Type masterType = Type.GetTypeFromProgID("IMAPI2.MsftDiscMaster2");
        if (masterType == null) throw new InvalidOperationException("Windows disc burning is not available on this PC.");
        object master = Activator.CreateInstance(masterType);
        int count = Convert.ToInt32(Get(master, "Count"));
        if (count <= 0) throw new InvalidOperationException("Windows did not find a disc burner.");

        object recorder = null;
        bool exact = false;
        for (int i = 0; i < count; i++)
        {
            string id = Convert.ToString(GetIndex(master, "Item", i));
            Type recType = Type.GetTypeFromProgID("IMAPI2.MsftDiscRecorder2");
            object rec = Activator.CreateInstance(recType);
            Invoke(rec, "InitializeDiscRecorder", id);
            bool match = Matches(rec, device);
            if (match || (!exact && count == 1))
            {
                recorder = rec;
                exact = match;
                if (match) break;
            }
        }
        if (recorder == null) throw new InvalidOperationException("The selected drive is not a disc burner.");

        try
        {
            Invoke(recorder, "AcquireExclusiveAccess", true, "Orfeus");
            if (erase)
            {
                Type eraseType = Type.GetTypeFromProgID("IMAPI2.MsftDiscFormat2Erase");
                object eraser = Activator.CreateInstance(eraseType);
                Set(eraser, "Recorder", recorder);
                Set(eraser, "ClientName", "Orfeus");
                Set(eraser, "FullErase", false);
                try
                {
                    Invoke(eraser, "EraseMedia");
                }
                catch (Exception ex)
                {
                    throw new InvalidOperationException("Blanking failed. " + DeepMessage(ex));
                }
            }

            Type taoType = Type.GetTypeFromProgID("IMAPI2.MsftDiscFormat2TrackAtOnce");
            object tao = Activator.CreateInstance(taoType);
            Set(tao, "Recorder", recorder);
            Set(tao, "ClientName", "Orfeus");
            Invoke(tao, "PrepareMedia");
            try
            {
                foreach (string file in files)
                {
                    if (file.Length == 0) continue;
                    IStream stream;
                    int hr = SHCreateStreamOnFileEx(file, 0x40, 0, false, IntPtr.Zero, out stream);
                    if (hr != 0) Marshal.ThrowExceptionForHR(hr);
                    try
                    {
                        Invoke(tao, "AddAudioTrack", stream);
                    }
                    finally
                    {
                        Marshal.FinalReleaseComObject(stream);
                    }
                }
                Invoke(tao, "ReleaseMedia");
            }
            catch
            {
                try { Invoke(tao, "CancelAddTrack"); } catch { }
                throw;
            }
        }
        finally
        {
            try { Invoke(recorder, "ReleaseExclusiveAccess"); } catch { }
        }
    }

    static bool Matches(object recorder, string device)
    {
        string want = (device ?? "").Trim();
        if (want.Length == 2 && want[1] == ':')
        {
            foreach (string path in Strings(Get(recorder, "VolumePathNames")))
            {
                if (path.Length > 0 && char.ToUpperInvariant(path[0]) == char.ToUpperInvariant(want[0])) return true;
            }
            return false;
        }
        if (want.Length > 5 && want.Substring(0, 5).Equals("CDROM", StringComparison.OrdinalIgnoreCase))
        {
            int unit;
            if (int.TryParse(want.Substring(5), out unit))
            {
                int legacy = Convert.ToInt32(Get(recorder, "LegacyDeviceNumber"));
                return legacy == unit;
            }
        }
        return false;
    }

    static string[] Strings(object value)
    {
        if (value == null) return new string[0];
        string text = value as string;
        if (text != null) return new string[] { text };
        Array array = value as Array;
        if (array != null)
        {
            string[] result = new string[array.Length];
            for (int i = 0; i < array.Length; i++) result[i] = Convert.ToString(array.GetValue(i));
            return result;
        }
        return new string[] { Convert.ToString(value) };
    }

    static object Get(object target, string name)
    {
        return target.GetType().InvokeMember(name, GetProp, null, target, null);
    }

    static object GetIndex(object target, string name, int index)
    {
        return target.GetType().InvokeMember(name, GetProp, null, target, new object[] { index });
    }

    static void Set(object target, string name, object value)
    {
        target.GetType().InvokeMember(name, SetProp, null, target, new object[] { value });
    }

    static object Invoke(object target, string name, params object[] args)
    {
        return target.GetType().InvokeMember(name, Call, null, target, args.Length == 0 ? null : args);
    }

    static string DeepMessage(Exception ex)
    {
        Exception cur = ex;
        while (cur.InnerException != null) cur = cur.InnerException;
        COMException com = cur as COMException;
        if (com != null) return com.Message + " (0x" + ((uint)com.ErrorCode).ToString("X8") + ")";
        return cur.Message;
    }
}

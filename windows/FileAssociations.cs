using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32;

namespace TSViewerCAD
{
    /// Meldet die App pro Benutzer (HKCU, ohne Adminrechte) für "Öffnen mit" und die Standard-Apps an.
    static class FileAssociations
    {
        const string Classes = @"Software\Classes\";
        const string Capabilities = @"Software\TSViewerCAD\Capabilities";

        static readonly (string id, string name, string[] exts)[] Types =
        {
            ("TSViewerCAD.step", "STEP-CAD-Modell", new[] { ".stp", ".step" }),
            ("TSViewerCAD.iges", "IGES-CAD-Modell", new[] { ".igs", ".iges" }),
            ("TSViewerCAD.brep", "BREP-CAD-Modell", new[] { ".brep", ".brp" }),
            ("TSViewerCAD.stl", "STL-Netz", new[] { ".stl" }),
            ("TSViewerCAD.dwg", "DWG-Zeichnung", new[] { ".dwg" }),
            ("TSViewerCAD.dxf", "DXF-Zeichnung", new[] { ".dxf" }),
        };

        [DllImport("shell32.dll")] static extern void SHChangeNotify(int id, uint flags, IntPtr a, IntPtr b);

        static void Set(string key, string name, string value)
        {
            using (var k = Registry.CurrentUser.CreateSubKey(key)) k.SetValue(name, value);
        }

        public static void Register()
        {
            string exe = Application.ExecutablePath;
            Set(Capabilities, "ApplicationName", "TSViewerCAD");
            Set(Capabilities, "ApplicationDescription", "CAD-Viewer für STEP, IGES, BREP, STL, DWG und DXF");
            foreach (var (id, name, exts) in Types)
            {
                Set(Classes + id, "", name);
                Set(Classes + id + @"\DefaultIcon", "", "\"" + exe + "\",0");
                Set(Classes + id + @"\shell\open\command", "", "\"" + exe + "\" \"%1\"");
                foreach (var ext in exts)
                {
                    Set(Classes + ext + @"\OpenWithProgids", id, "");
                    Set(Capabilities + @"\FileAssociations", ext, id);
                }
            }
            Set(@"Software\RegisteredApplications", "TSViewerCAD", Capabilities);
            SHChangeNotify(0x08000000 /* SHCNE_ASSOCCHANGED */, 0, IntPtr.Zero, IntPtr.Zero);
        }

        public static void Unregister()
        {
            foreach (var (id, _, exts) in Types)
            {
                Registry.CurrentUser.DeleteSubKeyTree(Classes + id, false);
                foreach (var ext in exts)
                    using (var k = Registry.CurrentUser.OpenSubKey(Classes + ext + @"\OpenWithProgids", true)) k?.DeleteValue(id, false);
            }
            using (var k = Registry.CurrentUser.OpenSubKey(@"Software\RegisteredApplications", true)) k?.DeleteValue("TSViewerCAD", false);
            Registry.CurrentUser.DeleteSubKeyTree(@"Software\TSViewerCAD", false);
            SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero);
        }
    }
}

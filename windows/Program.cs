// TSViewerCAD – Windows-Hülle (WinForms + WebView2). Gegenstück zu Sources/main.swift.
// Rendering/Parsing passiert im gemeinsamen Web-Teil (Resources/web).

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace TSViewerCAD
{
    static class Program
    {
        public static readonly string[] Extensions = { "stp", "step", "igs", "iges", "brep", "brp", "stl", "dwg", "dxf" };
        public static readonly string DataDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "TSViewerCAD");

        [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int processId);

        public static bool IsSupported(string path) =>
            Extensions.Contains(Path.GetExtension(path).TrimStart('.').ToLowerInvariant());

        [STAThread]
        static int Main(string[] args)
        {
            // Vom Installer benutzt
            if (args.Length == 1 && args[0] == "--register") { FileAssociations.Register(); return 0; }
            if (args.Length == 1 && args[0] == "--unregister") { FileAssociations.Unregister(); return 0; }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            var files = args.Select(FullPath).Where(p => p != null && IsSupported(p)).ToArray();

            // Nur eine Instanz: Doppelklick im Explorer lädt in das offene Fenster (zum direkten Vergleichen)
            string id = "TSViewerCAD-" + WindowsIdentity.GetCurrent().User + "-" + Process.GetCurrentProcess().SessionId;
            using (var mutex = new Mutex(true, "Local\\" + id, out bool first))
            {
                if (!first && SendToRunningInstance(id, files)) return 0;

                Directory.CreateDirectory(DataDir);
                Log.Start();
                var context = new ViewerContext();
                context.OpenFiles(files);
                if (first) StartServer(id, context);
                Application.Run(context);
                GC.KeepAlive(mutex);
            }
            return 0;
        }

        static string FullPath(string arg)
        {
            try { return Path.GetFullPath(arg); } catch (Exception) { return null; }
        }

        static bool SendToRunningInstance(string pipe, string[] files)
        {
            try
            {
                AllowSetForegroundWindow(-1);
                using (var client = new NamedPipeClientStream(".", pipe, PipeDirection.Out))
                {
                    client.Connect(8000);
                    var data = Encoding.UTF8.GetBytes(string.Join("\n", files));
                    client.Write(data, 0, data.Length);
                }
                return true;
            }
            catch (Exception) { return false; }
        }

        static void StartServer(string pipe, ViewerContext context)
        {
            var thread = new Thread(() =>
            {
                while (true)
                {
                    try
                    {
                        using (var server = new NamedPipeServerStream(pipe, PipeDirection.In, 1))
                        {
                            server.WaitForConnection();
                            string text;
                            using (var reader = new StreamReader(server, Encoding.UTF8)) text = reader.ReadToEnd();
                            var files = text.Split(new[] { '\n' }, StringSplitOptions.RemoveEmptyEntries);
                            context.Post(() => context.OpenFiles(files));
                        }
                    }
                    catch (Exception e) { Log.Write("Pipe: " + e.Message); Thread.Sleep(200); }
                }
            }) { IsBackground = true };
            thread.Start();
        }
    }

    /// Protokoll der letzten Sitzung: %LOCALAPPDATA%\TSViewerCAD\log.txt
    static class Log
    {
        static readonly object Gate = new object();
        static string FilePath => Path.Combine(Program.DataDir, "log.txt");

        public static void Start()
        {
            try { File.WriteAllText(FilePath, ""); } catch (Exception) { }
        }

        public static void Write(string text)
        {
            lock (Gate)
            {
                try { File.AppendAllText(FilePath, DateTime.Now.ToString("HH:mm:ss.fff ") + text + Environment.NewLine); }
                catch (Exception) { }
            }
        }
    }

    /// Verwaltet die Fenster; die App endet mit dem letzten Fenster.
    sealed class ViewerContext : ApplicationContext
    {
        readonly List<ViewerForm> windows = new List<ViewerForm>();
        readonly Control dispatcher = new Control();
        ViewerForm active;

        public ViewerContext() { _ = dispatcher.Handle; }

        public void Post(Action action) => dispatcher.BeginInvoke(action);

        public ViewerForm NewWindow()
        {
            var form = new ViewerForm(this, active);
            windows.Add(form);
            active = form;
            form.Activated += (s, e) => active = form;
            form.FormClosed += (s, e) =>
            {
                windows.Remove(form);
                if (active == form) active = windows.LastOrDefault();
                if (windows.Count == 0) ExitThread();
            };
            form.Show();
            return form;
        }

        public void OpenFiles(string[] files)
        {
            var form = active ?? NewWindow();
            form.OpenFiles(files);
            form.BringToUser();
        }
    }
}

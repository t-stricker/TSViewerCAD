using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace TSViewerCAD
{
    sealed class ViewerForm : Form
    {
        // ".invalid" ist reserviert und existiert nie im Internet; alle Anfragen beantwortet die App selbst.
        const string Origin = "https://app.tsviewer.invalid";
        const string FilePrefix = "/__file/";
        const string SettingsKey = @"Software\TSViewerCAD";

        static readonly string WebRoot = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "web") + Path.DirectorySeparatorChar;
        static readonly ConcurrentDictionary<string, string> Files = new ConcurrentDictionary<string, string>();
        static Task<CoreWebView2Environment> environment;

        [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
        [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern void SHAddToRecentDocs(uint flags, string path);
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);

        readonly ViewerContext context;
        readonly WebView2 web = new WebView2();
        readonly MenuStrip menu = new MenuStrip();
        readonly List<string> pending = new List<string>();
        readonly Dictionary<Keys, Action> shortcuts = new Dictionary<Keys, Action>();
        readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
        bool ready;
        bool fullScreen;
        FormWindowState stateBeforeFullScreen;
        Keys lastKey;
        int lastKeyTick;

        public ViewerForm(ViewerContext context, Form previous)
        {
            this.context = context;
            Text = "TSViewerCAD";
            BackColor = Color.FromArgb(27, 29, 34);
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);

            web.Dock = DockStyle.Fill;
            web.DefaultBackgroundColor = BackColor;
            web.KeyDown += (s, e) => { if (HandleShortcut(e.KeyData)) e.Handled = true; };
            BuildMenu();
            Controls.Add(web);
            Controls.Add(menu);
            MainMenuStrip = menu;

            PlaceWindow(previous);
            FormClosing += (s, e) => SavePlacement();
            Load += async (s, e) => await StartAsync();
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            int on = 1;
            DwmSetWindowAttribute(Handle, 20 /* DWMWA_USE_IMMERSIVE_DARK_MODE */, ref on, sizeof(int));
        }

        // MARK: WebView

        async Task StartAsync()
        {
            try
            {
                environment = environment ?? CoreWebView2Environment.CreateAsync(null, Path.Combine(Program.DataDir, "WebView2"));
                await web.EnsureCoreWebView2Async(await environment);
                if (IsDisposed) return;
                var core = web.CoreWebView2;
                Log.Write("WebView2 " + core.Environment.BrowserVersionString);

                core.Settings.AreBrowserAcceleratorKeysEnabled = false; // Strg+P, Strg+R … gehören der App
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.IsZoomControlEnabled = false;
                core.Settings.IsPinchZoomEnabled = false;
                core.Settings.IsSwipeNavigationEnabled = false;

                core.AddWebResourceRequestedFilter(Origin + "/*", CoreWebView2WebResourceContext.All,
                    CoreWebView2WebResourceRequestSourceKinds.All);
                core.WebResourceRequested += OnResourceRequested;
                core.WebMessageReceived += OnMessage;
                core.NavigationStarting += (s, e) =>
                {
                    if (e.Uri.StartsWith(Origin + "/", StringComparison.OrdinalIgnoreCase)) { ready = false; return; }
                    e.Cancel = true;
                    OpenExternal(e.Uri);
                };
                core.NewWindowRequested += (s, e) => { e.Handled = true; OpenExternal(e.Uri); };
                core.ProcessFailed += (s, e) =>
                {
                    Log.Write("ProcessFailed: " + e.ProcessFailedKind);
                    if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
                        BeginInvoke((Action)(() => core.Reload()));
                };
                core.Navigate(Origin + "/index.html");
            }
            catch (WebView2RuntimeNotFoundException)
            {
                Fail("Die Microsoft Edge WebView2-Runtime fehlt. Sie ist normalerweise Teil von Windows 11.\n\n" +
                     "Download: https://go.microsoft.com/fwlink/p/?LinkId=2124703");
            }
            catch (Exception ex)
            {
                if (IsDisposed) return;
                Log.Write("Start: " + ex);
                Fail("Die Anzeige konnte nicht gestartet werden:\n\n" + ex.Message);
            }
        }

        void Fail(string message)
        {
            environment = null;
            MessageBox.Show(this, message, "TSViewerCAD", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }

        static string MimeType(string path)
        {
            switch (Path.GetExtension(path).ToLowerInvariant())
            {
                case ".html": return "text/html; charset=utf-8";
                case ".js": case ".mjs": return "text/javascript; charset=utf-8";
                case ".css": return "text/css; charset=utf-8";
                case ".wasm": return "application/wasm";
                case ".json": return "application/json";
                case ".svg": return "image/svg+xml";
                case ".png": return "image/png";
                default: return "application/octet-stream";
            }
        }

        async void OnResourceRequested(object sender, CoreWebView2WebResourceRequestedEventArgs e)
        {
            var deferral = e.GetDeferral();
            try
            {
                var env = web.CoreWebView2.Environment;
                string path = Uri.UnescapeDataString(new Uri(e.Request.Uri).AbsolutePath);
                string target = null, mime = "application/octet-stream";
                if (path.StartsWith(FilePrefix, StringComparison.Ordinal))
                {
                    Files.TryGetValue(path.Substring(FilePrefix.Length), out target);
                }
                else
                {
                    string candidate = Path.GetFullPath(Path.Combine(WebRoot, path.TrimStart('/').Replace('/', '\\')));
                    // Kein Ausbrechen aus dem Web-Ordner
                    if (candidate.StartsWith(WebRoot, StringComparison.OrdinalIgnoreCase)) { target = candidate; mime = MimeType(candidate); }
                }

                byte[] data = null;
                if (target != null)
                {
                    // Im Hintergrund lesen, damit langsame Netzlaufwerke das Fenster nicht blockieren
                    try { data = await Task.Run(() => ReadAll(target)); }
                    catch (Exception ex) { Log.Write("Lesen: " + target + ": " + ex.Message); }
                }
                e.Response = data == null
                    ? env.CreateWebResourceResponse(null, 404, "Not Found", "Content-Type: text/plain")
                    : env.CreateWebResourceResponse(new MemoryStream(data), 200, "OK",
                        "Content-Type: " + mime + "\r\nContent-Length: " + data.Length + "\r\nCache-Control: no-cache");
            }
            catch (Exception ex) { Log.Write("Anfrage: " + ex.Message); }
            finally { deferral.Complete(); }
        }

        // Liest auch Dateien, die gerade im CAD-Programm geöffnet sind
        static byte[] ReadAll(string path)
        {
            using (var f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1 << 16, FileOptions.SequentialScan))
            {
                var data = new byte[f.Length];
                int offset = 0, n;
                while (offset < data.Length && (n = f.Read(data, offset, data.Length - offset)) > 0) offset += n;
                if (offset != data.Length) throw new EndOfStreamException();
                return data;
            }
        }

        // JS -> C#
        void OnMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (!(json.DeserializeObject(e.WebMessageAsJson) is Dictionary<string, object> body)) return;
            body.TryGetValue("type", out object type);
            body.TryGetValue("text", out object text);
            switch (type as string)
            {
                case "ready":
                    ready = true;
                    Log.Write("ready");
                    if (pending.Count > 0) { Send(pending.ToArray()); pending.Clear(); }
                    break;
                case "openDialog":
                    BeginInvoke((Action)ShowOpenDialog); // Dialog nicht innerhalb des WebView-Ereignisses öffnen
                    break;
                case "title":
                    Text = string.IsNullOrEmpty(text as string) ? "TSViewerCAD" : (string)text;
                    break;
                case "log":
                    Log.Write("[web] " + text);
                    break;
            }
        }

        // Dateien an das Web-Frontend übergeben (oder puffern, bis es bereit ist)
        public void OpenFiles(IEnumerable<string> paths)
        {
            var files = paths.Where(Program.IsSupported).ToArray();
            if (files.Length == 0) return;
            foreach (var f in files) SHAddToRecentDocs(3 /* SHARD_PATHW */, f);
            if (ready) Send(files); else pending.AddRange(files);
        }

        void Send(string[] files)
        {
            var list = files.Select(f =>
            {
                string token = Guid.NewGuid().ToString("N");
                Files[token] = f;
                return new Dictionary<string, string> { ["name"] = Path.GetFileName(f), ["url"] = Origin + FilePrefix + token, ["path"] = f };
            }).ToArray();
            Run("window.tsv && window.tsv.openFiles(" + json.Serialize(list) + ")");
        }

        void Command(string name) => Run("window.tsv && window.tsv.command('" + name + "')");

        async void Run(string script)
        {
            if (web.CoreWebView2 == null) return;
            try { await web.CoreWebView2.ExecuteScriptAsync(script); }
            catch (Exception ex) { Log.Write("Script: " + ex.Message); }
        }

        static void OpenExternal(string uri)
        {
            if (!uri.StartsWith("https://", StringComparison.OrdinalIgnoreCase) && !uri.StartsWith("http://", StringComparison.OrdinalIgnoreCase)) return;
            try { Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true }); }
            catch (Exception ex) { Log.Write("Link: " + ex.Message); }
        }

        public void ShowOpenDialog()
        {
            string all = string.Join(";", Program.Extensions.Select(x => "*." + x));
            using (var d = new OpenFileDialog
            {
                Multiselect = true,
                Title = "CAD-Datei(en) auswählen",
                Filter = "CAD-Dateien|" + all +
                    "|STEP (*.stp, *.step)|*.stp;*.step|IGES (*.igs, *.iges)|*.igs;*.iges|BREP (*.brep, *.brp)|*.brep;*.brp" +
                    "|STL (*.stl)|*.stl|DWG / DXF (*.dwg, *.dxf)|*.dwg;*.dxf",
            })
            {
                if (d.ShowDialog(this) == DialogResult.OK) OpenFiles(d.FileNames);
            }
            web.Focus();
        }

        public void BringToUser()
        {
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Activate();
            SetForegroundWindow(Handle);
            web.Focus();
        }

        // MARK: Menü und Tasten

        void BuildMenu()
        {
            menu.BackColor = Color.FromArgb(34, 37, 44);
            menu.ForeColor = Color.FromArgb(227, 230, 236);
            menu.Renderer = new DarkRenderer();

            var file = TopMenu("&Datei");
            Item(file, "Ö&ffnen / Hinzufügen …", ShowOpenDialog, Keys.Control | Keys.O, "Strg+O");
            Item(file, "&In neuem Fenster öffnen …", () => context.NewWindow().ShowOpenDialog(), Keys.Control | Keys.Shift | Keys.O, "Strg+Umschalt+O");
            Item(file, "&Neues Fenster", () => context.NewWindow(), Keys.Control | Keys.N, "Strg+N");
            file.DropDownItems.Add(new ToolStripSeparator());
            Item(file, "&Alle Modelle entfernen", () => Command("clear"), Keys.Control | Keys.Shift | Keys.Back, "Strg+Umschalt+Rücktaste");
            file.DropDownItems.Add(new ToolStripSeparator());
            Item(file, "Als &Standard-App festlegen …", MakeDefault);
            file.DropDownItems.Add(new ToolStripSeparator());
            Item(file, "Fenster s&chließen", Close, Keys.Control | Keys.W, "Strg+W");

            var view = TopMenu("&Ansicht");
            Item(view, "Alles &einpassen", () => Command("fit"), Keys.Control | Keys.D0, "Strg+0");
            shortcuts[Keys.Control | Keys.NumPad0] = () => Command("fit");
            Item(view, "&Neu laden", () => web.CoreWebView2?.Reload(), Keys.F5, "F5");
            view.DropDownItems.Add(new ToolStripSeparator());
            Item(view, "&Vollbild", ToggleFullScreen, Keys.F11, "F11");

            var help = TopMenu("&Hilfe");
            Item(help, "&Tastenkürzel und Bedienung", () => Command("help"), Keys.F1, "F1");
            Item(help, "&Über TSViewerCAD", () => MessageBox.Show(this,
                "TSViewerCAD " + typeof(Program).Assembly.GetName().Version.ToString(3) + "\n\n" +
                "Freie Software unter GPL-3.0\nhttps://github.com/t-stricker/TSViewerCAD\n\n" +
                "STEP-Import: OpenCascade (LGPL) via occt-import-js\nDWG/DXF: GNU LibreDWG (GPL)\nRendering: three.js (MIT)",
                "Über TSViewerCAD", MessageBoxButtons.OK, MessageBoxIcon.Information));
        }

        ToolStripMenuItem TopMenu(string title)
        {
            var m = new ToolStripMenuItem(title) { ForeColor = menu.ForeColor };
            menu.Items.Add(m);
            return m;
        }

        void Item(ToolStripMenuItem parent, string title, Action action, Keys key = Keys.None, string keyText = null)
        {
            var item = new ToolStripMenuItem(title) { ShortcutKeyDisplayString = keyText, ForeColor = menu.ForeColor };
            item.Click += (s, e) => action();
            parent.DropDownItems.Add(item);
            if (key != Keys.None) shortcuts[key] = action;
        }

        // Tasten kommen je nach Fokus vom Fenster oder von der WebView; doppelte Meldungen werden verworfen.
        bool HandleShortcut(Keys key)
        {
            if (!shortcuts.TryGetValue(key, out Action action)) return false;
            int now = Environment.TickCount;
            if (key == lastKey && unchecked(now - lastKeyTick) < 100) return true;
            lastKey = key;
            lastKeyTick = now;
            BeginInvoke(action);
            return true;
        }

        protected override bool ProcessCmdKey(ref Message msg, Keys keyData) =>
            HandleShortcut(keyData) || base.ProcessCmdKey(ref msg, keyData);

        void ToggleFullScreen()
        {
            if (!fullScreen)
            {
                stateBeforeFullScreen = WindowState;
                WindowState = FormWindowState.Normal; // sonst bleibt die Taskleiste sichtbar
                FormBorderStyle = FormBorderStyle.None;
                WindowState = FormWindowState.Maximized;
            }
            else
            {
                WindowState = FormWindowState.Normal;
                FormBorderStyle = FormBorderStyle.Sizable;
                WindowState = stateBeforeFullScreen;
            }
            fullScreen = !fullScreen;
            menu.Visible = !fullScreen;
        }

        void MakeDefault()
        {
            // Windows 11 erlaubt Programmen nicht, sich selbst als Standard zu setzen; das geht nur in den Einstellungen.
            try
            {
                FileAssociations.Register();
                MessageBox.Show(this, "Es öffnen sich jetzt die Windows-Einstellungen für TSViewerCAD.\n\n" +
                    "Dort die gewünschten Dateitypen (.stp, .step, .stl, .dwg …) anklicken und TSViewerCAD auswählen.",
                    "Standard-App festlegen", MessageBoxButtons.OK, MessageBoxIcon.Information);
                Process.Start(new ProcessStartInfo("ms-settings:defaultapps?registeredAppUser=TSViewerCAD") { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                MessageBox.Show(this, ex.Message, "TSViewerCAD", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        // MARK: Fensterposition

        void PlaceWindow(Form previous)
        {
            StartPosition = FormStartPosition.Manual;
            float scale = DeviceDpi / 96f;
            var area = Screen.FromPoint(Cursor.Position).WorkingArea;
            MinimumSize = new Size(Math.Min((int)(800 * scale), area.Width), Math.Min((int)(500 * scale), area.Height));
            int w = Math.Min((int)(1400 * scale), area.Width), h = Math.Min((int)(900 * scale), area.Height);
            var bounds = new Rectangle(area.X + (area.Width - w) / 2, area.Y + (area.Height - h) / 2, w, h);
            bool maximized = false;

            if (previous != null)
            {
                var p = previous.WindowState == FormWindowState.Normal ? previous.Bounds : previous.RestoreBounds;
                bounds = new Rectangle(p.X + 28, p.Y + 28, p.Width, p.Height);
            }
            else
            {
                using (var key = Registry.CurrentUser.OpenSubKey(SettingsKey))
                {
                    var v = (key?.GetValue("Window") as string)?.Split(',').Select(x => int.TryParse(x, out int n) ? n : 0).ToArray();
                    if (v != null && v.Length == 5 && v[2] > 0 && v[3] > 0)
                    {
                        // Nur übernehmen, wenn die Titelleiste auf einem vorhandenen Monitor liegt
                        var title = new Rectangle(v[0], v[1], v[2], 30);
                        bool visible = Screen.AllScreens.Any(s =>
                        {
                            var i = Rectangle.Intersect(s.WorkingArea, title);
                            return i.Width > 100 && i.Height > 10;
                        });
                        if (visible) { bounds = new Rectangle(v[0], v[1], v[2], v[3]); maximized = v[4] == 1; }
                    }
                }
            }
            Bounds = bounds;
            if (maximized) WindowState = FormWindowState.Maximized;
        }

        void SavePlacement()
        {
            if (fullScreen) ToggleFullScreen();
            var b = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            try
            {
                using (var key = Registry.CurrentUser.CreateSubKey(SettingsKey))
                    key.SetValue("Window", string.Join(",", b.X, b.Y, b.Width, b.Height, WindowState == FormWindowState.Maximized ? 1 : 0));
            }
            catch (Exception ex) { Log.Write("Fensterposition: " + ex.Message); }
        }
    }

    sealed class DarkRenderer : ToolStripProfessionalRenderer
    {
        public DarkRenderer() : base(new DarkColors()) { RoundedEdges = false; }

        sealed class DarkColors : ProfessionalColorTable
        {
            static readonly Color Back = Color.FromArgb(34, 37, 44), Hover = Color.FromArgb(54, 59, 70);
            public override Color ToolStripDropDownBackground => Back;
            public override Color ImageMarginGradientBegin => Back;
            public override Color ImageMarginGradientMiddle => Back;
            public override Color ImageMarginGradientEnd => Back;
            public override Color MenuStripGradientBegin => Back;
            public override Color MenuStripGradientEnd => Back;
            public override Color MenuItemSelected => Hover;
            public override Color MenuItemSelectedGradientBegin => Hover;
            public override Color MenuItemSelectedGradientEnd => Hover;
            public override Color MenuItemPressedGradientBegin => Hover;
            public override Color MenuItemPressedGradientMiddle => Hover;
            public override Color MenuItemPressedGradientEnd => Hover;
            public override Color MenuItemBorder => Hover;
            public override Color MenuBorder => Hover;
            public override Color SeparatorDark => Hover;
            public override Color SeparatorLight => Back;
        }
    }
}

// Setzt TSViewerCAD als Standard-App für .stp/.step – Aufruf: swift tools/set_default.swift "/Applications/TSViewerCAD.app"
import AppKit
import UniformTypeIdentifiers

let appURL = URL(fileURLWithPath: CommandLine.arguments[1])
let ids = ["com.tsviewer.step"] + ["stp", "step"].compactMap { UTType(filenameExtension: $0)?.identifier }
for id in Set(ids) {
    let status = LSSetDefaultRoleHandlerForContentType(id as CFString, .all, "com.tsviewer.cad" as CFString)
    print("  \(id): \(status == 0 ? "ok" : "Fehler \(status)")")
}

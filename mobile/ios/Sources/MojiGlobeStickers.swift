import SwiftUI
import UIKit
import ImageIO
import UniformTypeIdentifiers

private struct StickerPack: Codable {
    struct Sticker: Codable {
        let webp: String
        let emojis: [String]
    }
    let identifier: String
    let name: String
    let publisher: String
    let tray: String
    let stickers: [Sticker]

    func validate() throws {
        guard identifier.range(of: "^[a-f0-9]{24}$", options: .regularExpression) != nil,
              !name.isEmpty, name.count <= 128, (3...30).contains(stickers.count),
              validImage(tray, maxBytes: 50_000, edge: 96, type: UTType.png.identifier),
              stickers.allSatisfy({ validImage($0.webp, maxBytes: 100_000, edge: 512, type: UTType.webP.identifier) }) else {
            throw TransferError.invalidPack
        }
    }

    private func validImage(_ base64: String, maxBytes: Int, edge: Int, type: String) -> Bool {
        guard let data = Data(base64Encoded: base64), data.count <= maxBytes,
              let image = CGImageSourceCreateWithData(data as CFData, nil),
              CGImageSourceGetType(image).map({ $0 as String }) == type,
              CGImageSourceGetCount(image) == 1,
              let properties = CGImageSourceCopyPropertiesAtIndex(image, 0, nil) as? [String: Any] else {
            return false
        }
        return properties[kCGImagePropertyPixelWidth as String] as? Int == edge &&
            properties[kCGImagePropertyPixelHeight as String] as? Int == edge
    }

    func whatsappPayload() throws -> Data {
        try JSONSerialization.data(withJSONObject: [
            "identifier": identifier, "name": name, "publisher": publisher,
            "tray_image": tray, "animated_sticker_pack": false,
            "stickers": stickers.map { ["image_data": $0.webp, "emojis": Array($0.emojis.prefix(3))] }
        ])
    }
}

private enum TransferError: Error { case invalidLink, invalidPack }

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

private func loadPack(from link: String) async throws -> StickerPack {
    guard var endpoint = URLComponents(string: link.trimmingCharacters(in: .whitespacesAndNewlines)),
          endpoint.scheme == "https", endpoint.host != nil, endpoint.user == nil, endpoint.password == nil,
          let fragment = endpoint.fragment,
          fragment.range(of: "^whatsapp=[A-Za-z0-9_-]{32}$", options: .regularExpression) != nil else {
        throw TransferError.invalidLink
    }
    endpoint.path = "/api/whatsapp/redeem"
    endpoint.query = nil
    endpoint.fragment = nil
    guard let url = endpoint.url else { throw TransferError.invalidLink }
    var request = URLRequest(url: url, timeoutInterval: 45)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONSerialization.data(withJSONObject: ["token": String(fragment.dropFirst(9))])
    let (bytes, response) = try await URLSession.shared.bytes(for: request, delegate: NoRedirect())
    guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw TransferError.invalidLink }
    var body = Data()
    for try await byte in bytes {
        guard body.count < 4_300_000 else { throw TransferError.invalidPack }
        body.append(byte)
    }
    let pack = try JSONDecoder().decode(StickerPack.self, from: body)
    try pack.validate()
    return pack
}

@main struct MojiGlobeStickers: App {
    var body: some Scene {
        WindowGroup { PackScreen().tint(Color(red: 0.37, green: 0.24, blue: 0.72)) }
    }
}

@MainActor private struct PackScreen: View {
    @State private var link = ""
    @State private var packs: [StickerPack] = []
    @State private var message = ""
    @State private var loading = false
    @Environment(\.openURL) private var openURL

    var body: some View {
        NavigationStack {
            List {
                Section("Transfer a pack") {
                    TextField("MojiGlobe transfer link", text: $link)
                        .textContentType(.URL).keyboardType(.URL).autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                    Button("Load pack") { Task { await load() } }
                        .disabled(link.isEmpty || loading)
                    if loading { ProgressView() }
                    if !message.isEmpty { Text(message).foregroundStyle(.secondary) }
                }
                ForEach(packs, id: \.identifier) { pack in
                    Section(pack.name) {
                        if let data = Data(base64Encoded: pack.tray), let image = UIImage(data: data) {
                            Image(uiImage: image).accessibilityHidden(true)
                        }
                        Button("Add to WhatsApp") { install(pack) }
                    }
                }
            }
            .navigationTitle("MojiGlobe Stickers")
        }
    }

    private func load() async {
        loading = true
        defer { loading = false }
        do {
            let pack = try await loadPack(from: link)
            packs.removeAll { $0.identifier == pack.identifier }
            packs.insert(pack, at: 0)
            link = ""
            message = ""
        } catch {
            message = "Could not load the pack. Check the transfer link and try again."
        }
    }

    private func install(_ pack: StickerPack) {
        guard let target = URL(string: "whatsapp://stickerPack"),
              UIApplication.shared.canOpenURL(target),
              let data = try? pack.whatsappPayload() else {
            message = "WhatsApp is required to install this pack."
            return
        }
        UIPasteboard.general.setItems(
            [["net.whatsapp.third-party.sticker-pack": data]],
            options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(60)]
        )
        openURL(target)
    }
}

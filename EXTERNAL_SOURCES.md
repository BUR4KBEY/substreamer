# External sources

An external source is a separate HTTP service, run next to your Subsonic server, that lets
Substreamer browse and play music that is not in your library, and ask for a track to be
added to the library. Substreamer only speaks the protocol below. Which catalog the source
searches, where its audio comes from and how it adds files to your library is up to the
service; nothing about a specific service is built into the app.

Set it up in **Settings > Server > External source** by entering the service's base URL.
Nothing external is shown until a URL is set and the service answers.

## Protocol, version 1

All paths are relative to the base URL the user enters, for example
`https://music.example.com/ext`. Responses are JSON (`application/json; charset=utf-8`)
unless stated otherwise.

### Authentication

Every request carries the same Subsonic authentication query parameters the app sends to the
user's Subsonic server: `u`, `t` and `s` (token auth) or `u` and `p` (legacy auth), plus `v`
and `c`. The service checks them against that Subsonic server (for example with `ping`).
Because they are query parameters, stream URLs work as plain media URLs.

A missing or rejected login answers `401`. Any error answers a non-2xx status with
`{"error": "<message>"}`.

### Objects

```
Track  = { id, title, artist, artistId?, album?, albumId?, durationSec?, coverUrl?, isrc?, libraryTrackId? }
Album  = { id, title, artist, artistId?, year?, coverUrl?, trackCount?, libraryAlbumId? }
Artist = { id, name, coverUrl? }
Request = { id, trackId, state, message?, libraryTrackId? }
```

- `id` values are opaque strings owned by the external source. They are never Subsonic ids.
- `coverUrl` is an absolute URL the app can fetch without authentication.
- `libraryTrackId` / `libraryAlbumId`: when set, the item is already in the user's Subsonic
  library under that Subsonic id. The app shows and plays the library item instead.
- `Request.state` is one of `queued`, `working`, `done`, `failed`. `done` requests carry
  `libraryTrackId`. `message` is a human-readable status or error, shown as is.

### Endpoints

| Method and path | Answer |
|---|---|
| `GET /v1/capabilities` | `{ name, version: 1, features: [...] }`. `features` lists any of `search`, `albums`, `artists`, `stream`, `request`. The app hides what is not listed. |
| `GET /v1/search?q=<text>&limit=<n>` | `{ tracks: Track[], albums: Album[], artists: Artist[] }` |
| `GET /v1/albums/{id}` | `Album` plus `tracks: Track[]` |
| `GET /v1/artists/{id}` | `Artist` plus `topTracks: Track[]`, `albums: Album[]` |
| `GET /v1/tracks/{id}/stream` | Audio bytes with an `audio/*` content type. Supports `Range`. |
| `POST /v1/requests` with `{ trackIds: string[], playlistId?: string }` | `202` with `{ requests: Request[] }`, one per track. `playlistId` is a Subsonic playlist id the finished tracks are added to. |
| `GET /v1/requests?ids=<id>,<id>` | `{ requests: Request[] }`. Without `ids`: the user's recent requests, newest first. |

A request is the user asking for a track to be added to their library. The service decides
how; the app only polls `GET /v1/requests` until each request is `done` or `failed`.

# Bloodtag

[music-metadata](https://github.com/Borewit/music-metadata) 8.1.4 rewritten in [Blood](https://blood-lang.org): tags,
artwork and technical properties of audio files, as JSON of the same shape. A companion to
[Bloodprint](https://github.com/Sheraff/bloodprint).

```sh
$ bloodtag --skip-covers song.flac
{"format":{"container":"FLAC","codec":"FLAC","lossless":true,"duration":191.01,…},"common":{"title":"…","artist":"…",…}}
```

## Formats

| Files | Tags |
|---|---|
| MP3, MP2, MP1, AAC (ADTS) | ID3v1, ID3v2.2 to 2.4, APEv2 |
| FLAC | Vorbis comments, pictures, ID3 |
| MP4, M4A, M4B | iTunes items, chapters |
| Ogg: Vorbis, Opus, Speex | Vorbis comments, pictures |
| WAV, AIFF | RIFF INFO, Broadcast Wave, AIFF text, ID3v2 |
| Monkey's Audio, WavPack, Musepack | APEv2 |
| DSF, DSDIFF | ID3v2 |
| Matroska, WebM | Matroska tags, attached pictures |
| WMA, WMV (ASF) | ASF attributes, pictures |

These are all the formats music-metadata reads. Tags are mapped to `common` ones by the same tables, which include
ReplayGain, MusicBrainz and AcoustID identifiers.

## Command line

`bloodtag [OPTIONS] FILE...` prints one line of JSON for each file.

| Option | music-metadata | |
|---|---|---|
| `--duration` | `duration` | Read the whole file if that is what it takes to know the duration (VBR MP3 without a Xing header, raw AAC, and WebM recorded by browsers) |
| `--skip-covers` | `skipCovers` | Leave out artwork |
| `--chapters` | `includeChapters` | Include the chapters of audiobooks |
| `--native` | | Include `native`, the tags under the names they have in the file |

A file that cannot be read gets the line `{"error": "…"}` and a message on stderr, and the exit code is then 1.

## From Node.js

Binary data, such as `picture.data`, is in base64. This stands in for `parseFile`:

```js
import { execFile } from "node:child_process"
import { promisify } from "node:util"

const run = promisify(execFile)

export async function parseFile(path, { duration = false, skipCovers = false } = {}) {
	const options = [duration && "--duration", skipCovers && "--skip-covers"].filter(Boolean)
	const { stdout } = await run("bloodtag", [...options, "--", path], { maxBuffer: Infinity })
	const metadata = JSON.parse(stdout)
	for (const picture of metadata.common.picture ?? []) picture.data = Buffer.from(picture.data, "base64")
	return metadata
}
```

## Differences from music-metadata

Of the 186 files in music-metadata's test suite, 154 give the same result in every field of `format`, `common` and
`native`. In the others, bloodtag does better:

- **ID3v2**: tags with unsynchronization (ID3v2.2 and 2.3), UTF-16 without a byte order mark, and the names of
  encapsulated objects (`GEOB`) are read correctly. URLs do not end in NULs.
- **ID3v1**: the end of a long comment is not taken for a track number.
- **WAV and AIFF**: text that is not ASCII is read as UTF-8 or Latin-1 instead of being garbled.
- **MP4**: 64-bit sizes and times work.
- **Ogg**: the duration is known even if there is junk after the audio, and the bitrate of Opus does not count artwork.
  Speex files have tags.
- **Matroska and WebM**: files that do not say how long they are, such as recordings made by browsers, have a title, and with
  `--duration` a duration. `--skip-covers` works. Damaged files give what can still be read.
- **WMA**: the title is found in files from ffmpeg, artwork that has a description is not damaged, ratings go from 0 to 1,
  and `compilation` is right.
- **WavPack** files with more than two channels or an unusual sample rate are described correctly.
- **Musepack**: values are not listed twice.
- **DSF** files without tags have their properties.
- **MP1** files are recognized.
- `codecProfile` is `VBR` instead of `VNaN` if the quality is not stated.

Also, the format is recognized by the contents of a file, not by its name, and `quality.warnings` are worded differently.

## Speed

Time per file for 179 of those files (0.1 KB to 8 MB) with `duration: true`, on a Ryzen 9 9955HX:

| | |
|---|---|
| music-metadata, warmed up | 5.1 ms |
| Bloodtag, a new process for each file | 1.8 ms |
| Bloodtag, one process for all | 0.09 ms |

Files are mapped into memory, so only the parts that are looked at are read. Artwork is not copied: it is encoded from
the file to the output 24 KB at a time, so that a file with a cover of 10 MB takes 35 KB of heap. Exceptions are Ogg,
which stores artwork as text in pieces, and ID3v2 tags with unsynchronization. The process takes about 2 MB in all, plus the
pages of the file that were read, which belong to the system's cache.

## Build

Needs Blood 0.0.20 and Clang 16 or newer (`apt install clang`).

```sh
blood test
blood build -o bloodtag
```

## Tests

`blood test` checks 36 small files against what music-metadata says about them, the differences above, and that damaged
files do no harm. To compare with music-metadata itself, on its own samples or on your music:

```sh
git clone --depth 1 --branch v8.1.4 https://github.com/Borewit/music-metadata /tmp/music-metadata
cd tests/compare && npm install
node compare.mjs ../../bloodtag /tmp/music-metadata/test/samples
```

## Library

```blood
let m = bloodtag.parse(data, "song.mp3", bloodtag.Options { duration: true })?
let title = m.common.text("title") ?? "Untitled"
let seconds = m.format.duration ?? 0.0
let json = m.to_json(data)
```

[MIT](LICENSE.md), like music-metadata, from which the tables of tag names and the files `tests/data/upstream_*` come.

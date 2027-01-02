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
| `--duration` | `duration` | Read the whole file if that is what it takes to know the duration (MP3 without a Xing header, raw AAC, and WebM recorded by browsers). It also finds the bitrate of audio next to video in WebM. Without it, the duration of such an MP3 is an estimate from its first frames, or missing |
| `--skip-covers` | `skipCovers` | Leave out artwork |
| `--chapters` | `includeChapters` | Include the chapters of audiobooks |
| `--native` | | Include `native`, the tags under the names they have in the file |

If a file has less audio than it says, one of `quality.warnings` starts with `incomplete`, as in `incomplete: 14% of the audio
is there`. That works for FLAC, MP4, WAV, WMA, and MP3 with a Xing header, and does not need `--duration`.

A file that cannot be read gets the line `{"error": "…"}` and a message on stderr, and the exit code is then 1.

## From Node.js

Binary data, such as `picture.data`, is in base64. This stands in for `parseFile`:

```js
import { execFile } from "node:child_process"
import { promisify } from "node:util"

const run = promisify(execFile)

// Enough for covers of 45 MB. A file that was made to cause trouble fails, instead of filling the memory of the server.
const LIMITS = { maxBuffer: 64 * 1024 * 1024, timeout: 10_000 }

export async function parseFile(path, { duration = false, skipCovers = false } = {}) {
	const options = [duration && "--duration", skipCovers && "--skip-covers"].filter(Boolean)
	const { stdout } = await run("bloodtag", [...options, "--", path], LIMITS)
	const metadata = JSON.parse(stdout)
	for (const picture of metadata.common.picture ?? []) picture.data = Buffer.from(picture.data, "base64")
	return metadata
}
```

## Differences from music-metadata

Of the 186 files in music-metadata's test suite, 105 give the same result in every field of `format`, `common` and
`native`. 21 more only have technical properties that music-metadata leaves out. In the others, bloodtag does better:

- **MP3**: with `--duration`, frames are counted if there is no Xing header. music-metadata takes a file for constant
  bitrate if its first three frames are alike, as they are in silence, and can be off by a factor of four. The bitrate does
  not count tags and artwork, and is an average if it varies. The duration is right even if the Xing header is of another
  sample rate than the audio.
- **Years** are found anywhere in a date, so `07-02-2020` is not the year 7 and `23022020` not 2302, and 0 is taken for unknown.
- **Tags that contradict each other**: a track number, year or artist of a better tag is not mixed with that of a worse one,
  such as an old ID3v1 tag at the end of the file.
- **ID3v2**: tags with unsynchronization (ID3v2.2 and 2.3), UTF-16 without a byte order mark, and the names of
  encapsulated objects (`GEOB`) are read correctly. URLs do not end in NULs.
- **ID3v1**: the end of a long comment is not taken for a track number.
- **WAV and AIFF**: text that is not ASCII is read as UTF-8 or Latin-1 instead of being garbled.
- **More properties**: Matroska, WebM, Monkey's Audio and Speex have a bitrate, WMA a sample rate and a number of channels, and
  all formats say if they are lossless.
- **FLAC** files that do not say how long they are, because they were written to a pipe, have a duration and a bitrate.
- **MP4**: the bitrate is that of the first audio track, without video and other tracks. FLAC, Opus, MP3, Vorbis and PCM in MP4
  are recognized. The sample rate and the number of channels are those of the codec, also above 65 kHz and for HE-AAC. QuickTime
  files with such sample rates have properties. 64-bit sizes and times work, and fragmented files have a duration. All chapters are found, at the times the file
  gives, and those written by Nero as well.
- **WAV**: the bitrate of compressed audio is calculated instead of assumed, `lossless` goes by the codec, and 24-bit PCM is
  called that.
- **Ogg**: the duration is known even if there is junk after the audio, and does not count a last page that was cut off. The
  bitrate is what the file has, not what Vorbis aimed at, and does not count artwork. Speex files have tags.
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

Needs Blood 0.0.30 and Clang 16 or newer, or 18 on arm64 (`apt install clang`). On a Mac, that is Xcode 16.3 or newer.

```sh
blood test
blood build -o bloodtag
```

## Tests

`blood test` compares 36 small files with what music-metadata says about them, and where that is wrong or silent, checks
what is right, worked out by hand or decoded by ffmpeg (`tests/truth_tests.blood`). It also checks that damaged files do no
harm.

music-metadata is the reference for names and shapes, not for the truth. Two programs compare more files, such as
music-metadata's samples or your own music, with it and with ffmpeg:

```sh
git clone --depth 1 --branch v8.1.4 https://github.com/Borewit/music-metadata /tmp/music-metadata
cd tests/compare && npm install
node compare.mjs ../../bloodtag /tmp/music-metadata/test/samples
node ffmpeg.mjs ../../bloodtag /tmp/music-metadata/test/samples
```

The second tells what passed from what failed, what ffmpeg cannot decide (files that were cut off, mostly), and what has no
audio. GitHub runs it on the files in `tests/data`, with everything else, for each push, and keeps
the programs it builds: for Linux on x64 (with AVX2) and arm64, and for macOS on arm64.

## Library

```blood
let m = bloodtag.parse(data, "song.mp3", bloodtag.Options { duration: true })?
let title = m.common.text("title") ?? "Untitled"
let seconds = m.format.duration ?? 0.0
let json = m.to_json(data)
```

[MIT](LICENSE.md), like music-metadata, from which the tables of tag names and the files `tests/data/upstream_*` come.

// The video backgrounds that come with Lumen, one set per make of controller.
//
// They sit in a `backgrounds` folder beside the app (resources/backgrounds in an installed copy,
// build/backgrounds while developing). Which make a file belongs to is read from its name, so the
// set can be added to by dropping files in that folder, with no code change and nothing to edit:
// a name with "ps4", "ps5" or "playstation" in it is a PlayStation background, "xbox" an Xbox one,
// "switch" or "nintendo" a Nintendo one, and anything else is used when no make matches.
import { app } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { PadVideo } from '../shared/types';

export type PadVideoSets = { playstation: PadVideo[]; xbox: PadVideo[]; nintendo: PadVideo[]; other: PadVideo[] };

const VIDEO = /\.(mp4|webm|mkv|mov)$/i;

function folders(): string[] {
  const here = [path.join(process.resourcesPath ?? '', 'backgrounds'), path.join(app.getAppPath(), 'build', 'backgrounds')];
  // A copy run straight from the source tree has no resources folder of its own.
  return [...new Set(here.filter(Boolean))];
}

/** Which make a file is for, from its name alone. */
function makeOf(name: string): keyof PadVideoSets {
  const n = name.toLowerCase();
  if (/\bps[2345]\b|playstation|dual\s?shock|dual\s?sense/.test(n)) return 'playstation';
  if (/xbox|series\s?x|kinect/.test(n)) return 'xbox';
  if (/switch|nintendo|joy-?con/.test(n)) return 'nintendo';
  return 'other';
}

/** A name worth showing: no extension, and none of the noise a download leaves behind. */
function tidy(file: string): string {
  return file
    .replace(VIDEO, '')
    .replace(/\[(4k|1080p|60fps|hd)\]/gi, ' ')
    .replace(/\b(dynamic background|background loop|wallpaper loop)\b/gi, ' ')
    .replace(/[_\-]+/g, ' ')
    .replace(/\s+[-–]\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim() || file;
}

let cache: { at: number; sets: PadVideoSets } | undefined;

/**
 * Every background that came with Lumen, grouped by make. Read once a minute at most: the folder
 * does not change while the app runs unless someone adds a file to it, and then a minute is soon
 * enough.
 */
export async function bundledPadVideos(): Promise<PadVideoSets> {
  if (cache && Date.now() - cache.at < 60_000) return cache.sets;
  const sets: PadVideoSets = { playstation: [], xbox: [], nintendo: [], other: [] };
  const seen = new Set<string>();
  for (const dir of folders()) {
    let files: string[];
    try {
      files = await fs.readdir(dir);
    } catch {
      continue; // no such folder in this copy, which is fine
    }
    for (const file of files.sort()) {
      if (!VIDEO.test(file) || seen.has(file.toLowerCase())) continue;
      seen.add(file.toLowerCase());
      const full = path.join(dir, file);
      sets[makeOf(file)].push({ url: `lumen-img://local/?p=${encodeURIComponent(full)}`, name: tidy(file), bundled: true });
    }
  }
  cache = { at: Date.now(), sets };
  return sets;
}

export { makeOf as padVideoMakeOf, tidy as padVideoName };

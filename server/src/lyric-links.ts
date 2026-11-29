/**
 * Which songs borrow another song's lyrics, in `DATA_DIR/lyric-links.json`: an instrumental takes the lyrics that sit
 * beside the vocal song. Keyed by the borrowing song's track id. Read once, and written whole on every change.
 */
import path from 'node:path';
import { readJsonFile, writeJsonAtomic } from './store';

export interface LyricLink {
  /** The id of the song whose lyrics are used. */
  from: string;
  /** When the link was made, as an ISO time. */
  setAt: string;
  /** The id of the user who made it. */
  by: string;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export class LyricLinkStore {
  private readonly file: string;
  private readonly links = new Map<string, LyricLink>();
  /** Counts the changes, so a reader can tell the links have changed since it last looked. */
  private changes = 0;

  constructor(dataDir: string, private readonly now: () => number = Date.now) {
    this.file = path.join(dataDir, 'lyric-links.json');
    const raw = readJsonFile(this.file);
    const links = isObject(raw) && isObject(raw.links) ? raw.links : {};
    for (const [id, entry] of Object.entries(links)) {
      if (!isObject(entry) || typeof entry.from !== 'string') continue;
      this.links.set(id, {
        from: entry.from,
        setAt: typeof entry.setAt === 'string' ? entry.setAt : '',
        by: typeof entry.by === 'string' ? entry.by : '',
      });
    }
  }

  get(id: string): LyricLink | undefined {
    return this.links.get(id);
  }

  set(id: string, from: string, by: string): void {
    this.links.set(id, { from, setAt: new Date(this.now()).toISOString(), by });
    this.save();
  }

  /** Points a link at another source, keeping who made it and when. */
  repoint(id: string, from: string): void {
    const link = this.links.get(id);
    if (!link) return;
    this.links.set(id, { ...link, from });
    this.save();
  }

  clear(id: string): void {
    if (this.links.delete(id)) this.save();
  }

  /** Moves a link to the id its song has now (the file was moved). A link already made on the new id is kept. */
  rekey(oldId: string, newId: string): void {
    const link = this.links.get(oldId);
    if (!link || oldId === newId || this.links.has(newId)) return;
    this.links.delete(oldId);
    this.links.set(newId, link);
    this.save();
  }

  all(): ReadonlyMap<string, LyricLink> {
    return this.links;
  }

  /** A number that changes whenever the links do. */
  get version(): number {
    return this.changes;
  }

  private save(): void {
    this.changes += 1;
    writeJsonAtomic(this.file, { links: Object.fromEntries(this.links) });
  }
}

import { BUILD } from '../build';
import { changelogUrl, formatBuild } from '../shared/build-info';

/** Which build of the player this is, and the way to what changed in it. */
export function BuildLine() {
  return (
    <p className="build-line">
      Taiko {formatBuild(BUILD)} <a href={changelogUrl(BUILD)} target="_blank" rel="noreferrer">What's new</a>
    </p>
  );
}

import type { Camera } from "../api/types";
import { fmtTime } from "../lib/format";
import { nextIsland, type Island } from "../lib/timeline";
import type { PlayerApi } from "./usePlayer";

export type Layout = "side" | "pip" | "single";

function Slot({ cam, player, main, first, videoRef }: {
  cam: Camera; player: PlayerApi; main: boolean; first: boolean; videoRef: React.RefObject<HTMLVideoElement>;
}) {
  const err = player.mediaError[cam];
  const missing = player.cameraMissing[cam];
  return (
    <div className={`vslot ${main ? "main" : "small"}`} style={{ order: first ? 0 : 1 }}>
      <span className="vlabel">{cam === "road" ? "Road" : "Driver"}</span>
      {player.buffering && player.playing && <span className="vbuf"><span className="spinner" /></span>}
      <video ref={videoRef} muted playsInline preload="auto" disablePictureInPicture />
      {err && <div className="vmsg">{err}</div>}
      {!err && missing && <div className="vmsg">No {cam} camera file for this clip</div>}
    </div>
  );
}

export function DualPlayer({ player, layout, mainCam, islands, flash }: {
  player: PlayerApi; layout: Layout; mainCam: Camera; islands: Island[]; flash: string | null;
}) {
  const nx = player.inGap ? nextIsland(islands, player.t) : null;
  // Fixed element order (road, driver) so each <video> keeps its source; CSS `order` puts the main one first.
  return (
    <div className={`videos ${layout}`}>
      <Slot key="road" cam="road" player={player} main={layout === "side" || mainCam === "road"} first={mainCam === "road"} videoRef={player.roadRef} />
      <Slot key="driver" cam="driver" player={player} main={layout === "side" || mainCam === "driver"} first={mainCam === "driver"} videoRef={player.driverRef} />
      {player.inGap && (
        <div className="vslot" style={{ position: "absolute", inset: 0, zIndex: 5, background: "transparent" }}>
          <div className="vmsg">
            No video at this point of the recording.
            {nx ? ` Next clip starts in ${fmtTime(nx.start - player.t, false)} — press Space or ] to jump.` : " This is after the last clip."}
          </div>
        </div>
      )}
      {flash && <div key={flash} className="vflash">{flash.split("|")[0]}</div>}
      {player.preloadSrc && <video src={player.preloadSrc} preload="auto" muted style={{ display: "none" }} />}
    </div>
  );
}

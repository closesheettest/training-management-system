import { ScreenSharePresets, Track } from 'livekit-client'

// SHARP SCREEN SHARE (Nikki, 2026-12-24: "the screen is blurry"). The room keeps cameras smooth by softening the
// picture; a shared screen needs the opposite: keep the text sharp and drop frames instead. Captured up to 1440p
// (LiveKit's default is 1080p), with a readable 720p copy for small windows and slow connections (default: half size).
export const MAX_W = 2560
export const MAX_H = 1440
const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent
export const isSafari = /^((?!chrome|chromium|crios|fxios|edg|android).)*safari/i.test(ua)
// SAFARI (Nikki, 2026-12-31: still blurry, sharing from Safari). Asking Safari for a size can hand back a
// low-quality capture, so there we ask for none (LiveKit reads 0 as "no limit") and shrink on the way out instead.
export const SIZED = { width: MAX_W, height: MAX_H, frameRate: 15 }
export const UNSIZED = { width: 0, height: 0, frameRate: 15 }
export const SHARE_CAPTURE = { audio: true, selfBrowserSurface: 'include', contentHint: 'detail', resolution: isSafari ? UNSIZED : SIZED }
export const SHARE_PUBLISH = { degradationPreference: 'maintain-resolution', screenShareEncoding: { maxBitrate: 5_000_000, maxFramerate: 15 }, screenShareSimulcastLayers: [ScreenSharePresets.h720fps15] }

// How much to shrink a capture so it is sent at no more than 1440p (1 = send as is).
export const shrinkFor = (w, h) => Math.max(1, (w || 0) / MAX_W, (h || 0) / MAX_H)

// An unsized capture of a 5K screen is too heavy to send, so the full-size copy is capped at 1440p. Smaller copies are
// already smaller than that and stay as they are.
export async function capShareSize(pub) {
  if (!isSafari || pub?.source !== Track.Source.ScreenShare) return
  const sender = pub.track?.sender
  const { width, height } = pub.track?.mediaStreamTrack?.getSettings?.() || {}
  const shrink = shrinkFor(width, height)
  if (!sender || shrink === 1) return
  try {
    const p = sender.getParameters()
    if (!p.encodings?.length) return
    for (const e of p.encodings) e.scaleResolutionDownBy = Math.max(e.scaleResolutionDownBy || 1, shrink)
    await sender.setParameters(p)
  } catch (e) { console.warn('screen share: could not cap the size', e) }
}

// THE WHOLE SHARE, ALWAYS (Nikki, 2026-12-31: "why do I have to have my screen like this for him to see the entire
// window"). LiveKit's layout let the shared picture grow to its full height, so on a short window its bottom was pushed
// out of sight. The row and columns are held to the space there is; the picture then shrinks to fit (object-fit: contain).
export const SHARE_FIT_CSS = '.lk-focus-layout{box-sizing:border-box;grid-template-columns:minmax(0,1fr) minmax(0,5fr);grid-template-rows:minmax(0,1fr)}.lk-focus-layout>*{min-width:0;min-height:0}@media (max-width: 600px){.lk-focus-layout{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,5fr) minmax(0,1fr)}}'

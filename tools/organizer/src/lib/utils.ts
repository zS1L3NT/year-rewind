import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs))

export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
export const round3 = (v: number) => Math.round(v * 1000) / 1000
export const round2 = (v: number) => Math.round(v * 100) / 100
export const pad = (n: number) => String(n).padStart(2, "0")
export const clock = (s: number) => `${Math.floor(s / 60)}:${pad(Math.round(s % 60))}`
export const mediaSrc = (rel: string) => `/media/${rel.split("/").map(encodeURIComponent).join("/")}`
export const microThumbRel = (thumbRel: string) => thumbRel.replace(/\/thumb\.jpg$/, "/micro.jpg")
export const microSrc = (thumbRel: string) => mediaSrc(microThumbRel(thumbRel))
export const preview720Rel = (thumbRel: string) => thumbRel.replace(/\/thumb\.jpg$/, "/preview720.jpg")
export const previewVideoRel = (proxyRel: string) => proxyRel.replace(/\/motion\.mp4$/, "/preview720.mp4")
export const previewVideoSrc = (proxyRel: string) => mediaSrc(previewVideoRel(proxyRel))
export const exposureFilter = (ev?: number) => (ev && Math.abs(ev) > 0.005 ? `brightness(${(2 ** (ev / 2.2)).toFixed(3)})` : undefined)
export const formatExposure = (ev = 0) => `${ev > 0 ? "+" : ""}${ev.toFixed(2)} EV`

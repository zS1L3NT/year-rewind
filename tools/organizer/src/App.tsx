import * as DialogPrimitive from "@radix-ui/react-dialog"
import { Download, Film, ImagePlus, LayoutGrid, Minus, PanelLeftOpen, Plus, Redo2, RefreshCw, Trash2, Undo2 } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { type BurstSelection } from "@/components/BurstStagePreview"
import { ExportModal } from "@/components/ExportModal"
import { FrameBoard } from "@/components/FrameBoard"
import { FrameEditor } from "@/components/FrameEditor"
import { IntroEditor, type IntroEditorMode } from "@/components/IntroEditor"
import { type FilterMode, type KindFilter, LibraryPanel } from "@/components/LibraryPanel"
import { LightboxViewer } from "@/components/LightboxViewer"
import { ResizeHandle } from "@/components/ResizeHandle"
import { RewindPreviewModal } from "@/components/RewindPreviewModal"
import { YearPhotoPicker, type YearPickerSummary } from "@/components/YearPhotoPicker"
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogTitle
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Toaster } from "@/components/ui/sonner"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { allBurstItems, normalizeBurst, sortBurstCardsByDate } from "@/lib/burst"
import { defaultBubbles, isBubbleLayout, resolveLayout } from "@/lib/layouts"
import { analyzeFrameTiming, evenTrims, MAIN_BEATS } from "@/lib/rewindTiming"
import {
	type ApiState,
	BURST,
	CLOSING,
	type BubbleConfig,
	type Frame,
	type FrameItem,
	type FrameKey,
	type IntroConfig,
	type ItemPlacement,
	type LibraryItem,
	type NormalizedBurst,
	type Plan,
	type UnplaceScope
} from "@/lib/types"
import { cn, pad } from "@/lib/utils"

interface UndoStep {
	plan: string
	frame: FrameKey | null
}

interface PaneWidths {
	rail: number
	inspector: number
	drawer: number
	boardLibrary: number
}

const DEFAULT_PANES: PaneWidths = {
	rail: 164,
	inspector: 410,
	drawer: 360,
	boardLibrary: 460
}

const isBlankFrame = (f: Frame) => !f.items.length && !f.title && !f.notes && !f.layout && !f.removedMedia?.length
const namedSection = (k: FrameKey) =>
	k === BURST ? "the burst" : k === CLOSING ? "Closing Stack" : `Frame ${pad(k + 1)}`
const frameContentKey = (f: Frame) => {
	const { done: _, removedMedia: _r, ...rest } = f
	return JSON.stringify(rest)
}

const readStoredView = () => {
	try {
		return JSON.parse(localStorage.getItem("organizer-view") ?? "{}") as {
			filter?: FilterMode
			kind?: KindFilter
			frame?: FrameKey | null
			size?: number
		}
	} catch {
		return {}
	}
}

const readStoredPanes = (): PaneWidths => {
	try {
		const raw = JSON.parse(localStorage.getItem("organizer-panes") ?? "{}")
		return {
			rail: Number(raw.rail) || DEFAULT_PANES.rail,
			inspector: Number(raw.inspector) || DEFAULT_PANES.inspector,
			drawer: Number(raw.drawer) || DEFAULT_PANES.drawer,
			boardLibrary: Number(raw.boardLibrary) || DEFAULT_PANES.boardLibrary
		}
	} catch {
		return DEFAULT_PANES
	}
}

export function App() {
	const stored = useMemo(readStoredView, [])

	const [year, setYear] = useState("")
	const [items, setItems] = useState<LibraryItem[]>([])
	const [plan, setPlan] = useState<Plan | null>(null)
	const [saveStatus, setSaveStatus] = useState("Loading…")
	const [syncing, setSyncing] = useState(false)

	const [filter, setFilter] = useState<FilterMode>(stored.filter ?? "unplaced")
	const [kind, setKind] = useState<KindFilter>(stored.kind ?? "all")
	const [tileSize, setTileSize] = useState<number>(Number(stored.size) || 128)
	const [panes, setPanes] = useState<PaneWidths>(readStoredPanes)
	const [activeFrame, setActiveFrame] = useState<FrameKey | null>(stored.frame ?? null)
	const [introOpen, setIntroOpen] = useState(false)
	const [introMode, setIntroMode] = useState<IntroEditorMode>("cards")
	const [workspaceTab, setWorkspaceTab] = useState<"board" | "photos">("board")
	const [pickerReloadToken, setPickerReloadToken] = useState(0)
	const [pickerSummary, setPickerSummary] = useState<YearPickerSummary | null>(null)
	const [hasCustomAvatar, setHasCustomAvatar] = useState(false)
	const [avatarVersion, setAvatarVersion] = useState<string | null>(null)
	const [burstSelection, setBurstSelection] = useState<BurstSelection | null>(null)
	const [libraryOpen, setLibraryOpen] = useState<boolean>(false)
	const [isWideDesktop, setIsWideDesktop] = useState<boolean>(() =>
		typeof window !== "undefined" ? window.matchMedia("(min-width: 1280px)").matches : true
	)
	const [boardLibraryOpen, setBoardLibraryOpen] = useState<boolean | null>(null)
	const [selected, setSelected] = useState<Set<string>>(new Set())
	const [anchor, setAnchor] = useState<string | null>(null)
	const [viewerId, setViewerId] = useState<string | null>(null)
	const [viewerFrame, setViewerFrame] = useState<FrameKey | null>(null)
	const [watchVersion, setWatchVersion] = useState("")
	const watchRewindOpen = Boolean(watchVersion)
	const [watchStartIdx, setWatchStartIdx] = useState(0)
	const [watchStartTime, setWatchStartTime] = useState<number | undefined>(undefined)
	const [exportOpen, setExportOpen] = useState(false)
	const [pruneConfirmOpen, setPruneConfirmOpen] = useState(false)
	const [removeLibraryIds, setRemoveLibraryIds] = useState<string[] | null>(null)
	const [removingFromLibrary, setRemovingFromLibrary] = useState(false)

	const [undoCount, setUndoCount] = useState(0)
	const [redoCount, setRedoCount] = useState(0)

	const versionRef = useRef("")
	const planRef = useRef<Plan | null>(null)
	const activeFrameRef = useRef<FrameKey | null>(activeFrame)
	const undoRef = useRef<UndoStep[]>([])
	const redoRef = useRef<UndoStep[]>([])
	const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
	const savingRef = useRef<Promise<void>>(Promise.resolve())
	const textDirtyRef = useRef(false)
	const libraryTriggerRef = useRef<HTMLButtonElement | null>(null)

	planRef.current = plan
	activeFrameRef.current = activeFrame

	const byId = useMemo(() => new Map(items.map(i => [i.id, i])), [items])
	const importedIds = useMemo(() => new Set(items.map(i => i.id)), [items])

	const placement = useMemo(() => {
		const map = new Map<string, ItemPlacement>()
		if (!plan) return map
		plan.frames.forEach((f, i) => {
			for (const x of f.items) {
				const cur = map.get(x.id)
				if (cur) cur.frame = i
				else map.set(x.id, { frame: i, inBurst: false, inClosing: false })
			}
		})
		const burst = normalizeBurst(plan.burst)
		for (const card of burst.frames) {
			for (const x of card.items) {
				const cur = map.get(x.id)
				if (cur) cur.inBurst = true
				else map.set(x.id, { inBurst: true, inClosing: false })
			}
		}
		for (const card of burst.closing) {
			for (const x of card.items) {
				const cur = map.get(x.id)
				if (cur) cur.inClosing = true
				else map.set(x.id, { inBurst: false, inClosing: true })
			}
		}
		return map
	}, [plan])

	const nextEmptyFrame = useMemo(() => {
		if (!plan) return 0
		const i = plan.frames.findIndex(f => !f.items.length)
		return i === -1 ? plan.frames.length : i
	}, [plan])

	const load = useCallback(async () => {
		const state: ApiState = await (await fetch("/api/state")).json()
		const nextPlan: Plan = {
			...state.plan,
			burst: normalizeBurst(state.plan.burst),
			excluded: state.plan.excluded ?? []
		}
		versionRef.current = state.version
		planRef.current = nextPlan
		undoRef.current = []
		redoRef.current = []
		setUndoCount(0)
		setRedoCount(0)
		setYear(state.year)
		setItems(state.library.items)
		setHasCustomAvatar(Boolean(state.hasCustomAvatar))
		setAvatarVersion(state.avatarVersion ?? null)
		setPlan(nextPlan)
		document.title = `Rewind ${state.year} Organizer`
		setSaveStatus("Saved")

		setBoardLibraryOpen(prev => {
			if (prev !== null) return prev
			const placedIds = new Set<string>()
			nextPlan.frames.forEach(f => f.items.forEach(x => placedIds.add(x.id)))
			allBurstItems(nextPlan.burst).forEach(x => placedIds.add(x.id))
			const excl = new Set(nextPlan.excluded)
			const unplaced = state.library.items.filter(i => !placedIds.has(i.id) && !excl.has(i.id)).length
			return unplaced > 0
		})
	}, [])

	useEffect(() => {
		load().catch(() => setSaveStatus("Failed to load"))
	}, [load])

	useEffect(() => {
		try {
			localStorage.setItem("organizer-view", JSON.stringify({ filter, kind, frame: activeFrame, size: tileSize }))
		} catch {}
	}, [filter, kind, activeFrame, tileSize])

	useEffect(() => {
		const mq = window.matchMedia("(min-width: 1280px)")
		const onChange = () => setIsWideDesktop(mq.matches)
		mq.addEventListener("change", onChange)
		return () => mq.removeEventListener("change", onChange)
	}, [])

	useEffect(() => {
		try {
			localStorage.setItem("organizer-panes", JSON.stringify(panes))
		} catch {}
	}, [panes])

	useEffect(() => {
		if (!plan) return
		if (typeof activeFrame === "number" && activeFrame >= plan.frames.length) {
			setActiveFrame(null)
		}
	}, [plan, activeFrame])

	const flush = useCallback(() => {
		savingRef.current = savingRef.current.then(async () => {
			if (!saveTimerRef.current || !planRef.current) return
			clearTimeout(saveTimerRef.current)
			saveTimerRef.current = null
			try {
				const res = await fetch("/api/plan", {
					method: "PUT",
					body: JSON.stringify({ plan: planRef.current, version: versionRef.current })
				})
				if (res.status === 409) {
					toast("frames.json changed on disk — reloaded latest state")
					await load()
					return
				}
				if (!res.ok) throw new Error(res.statusText)
				const data = (await res.json()) as { version: string }
				versionRef.current = data.version
				setSaveStatus("Saved")
			} catch {
				setSaveStatus("Retrying save…")
				saveTimerRef.current = setTimeout(flush, 3000)
			}
		})
		return savingRef.current
	}, [load])

	const requireSavedPlan = useCallback(async () => {
		const requested = planRef.current
		await flush()
		if (saveTimerRef.current || requested !== planRef.current) throw new Error("The edit could not be confirmed. Check the save status and try again.")
		return versionRef.current
	}, [flush])

	const watchRewind = () => {
		void requireSavedPlan().then(setWatchVersion).catch(error => toast.error(error.message))
	}

	const scheduleSave = useCallback(() => {
		setSaveStatus("Saving…")
		if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
		saveTimerRef.current = setTimeout(flush, 300)
	}, [flush])

	useEffect(() => {
		const onPageHide = () => {
			if (saveTimerRef.current && planRef.current) {
				fetch("/api/plan", {
					method: "PUT",
					body: JSON.stringify({ plan: planRef.current, version: versionRef.current }),
					keepalive: true
				})
			}
		}
		const onFocus = async () => {
			await savingRef.current
			if (saveTimerRef.current || syncing) return
			try {
				const state: ApiState = await (await fetch("/api/state")).json()
				if (state.version !== versionRef.current && !saveTimerRef.current) load()
			} catch {}
		}
		window.addEventListener("pagehide", onPageHide)
		window.addEventListener("focus", onFocus)
		return () => {
			window.removeEventListener("pagehide", onPageHide)
			window.removeEventListener("focus", onFocus)
		}
	}, [load, syncing])

	const mutate = useCallback(
		(fn: (draft: Plan) => void, opts?: { skipHistory?: boolean; nextFrame?: FrameKey | null; preserveFrameDone?: boolean }) => {
			const cur = planRef.current
			if (!cur) return
			const beforeStr = JSON.stringify(cur)
			const draft: Plan = JSON.parse(beforeStr)
			fn(draft)
			if (!opts?.preserveFrameDone) {
				const sharedLen = Math.min(cur.frames.length, draft.frames.length)
				for (let i = 0; i < sharedLen; i++) {
					if (draft.frames[i].done && frameContentKey(cur.frames[i]) !== frameContentKey(draft.frames[i])) {
						delete draft.frames[i].done
					}
				}
			}
			const afterStr = JSON.stringify(draft)
			if (afterStr === beforeStr) return
			if (!opts?.skipHistory) {
				undoRef.current.push({ plan: beforeStr, frame: activeFrameRef.current })
				if (undoRef.current.length > 200) undoRef.current.shift()
				redoRef.current = []
				setUndoCount(undoRef.current.length)
				setRedoCount(0)
			}
			planRef.current = draft
			setPlan(draft)
			if (opts && "nextFrame" in opts) setActiveFrame(opts.nextFrame ?? null)
			scheduleSave()
		},
		[scheduleSave]
	)

	const handleMutateIntro = useCallback(
		(fn: (intro: IntroConfig) => void, skipHistory = false) => {
			mutate(
				draft => {
					draft.intro = { ...(draft.intro ?? {}) }
					fn(draft.intro)
				},
				{ skipHistory }
			)
		},
		[mutate]
	)

	const undo = useCallback(() => {
		if (!undoRef.current.length || !planRef.current) return
		redoRef.current.push({ plan: JSON.stringify(planRef.current), frame: activeFrameRef.current })
		const step = undoRef.current.pop()!
		const restored: Plan = JSON.parse(step.plan)
		planRef.current = restored
		setPlan(restored)
		setActiveFrame(step.frame)
		setUndoCount(undoRef.current.length)
		setRedoCount(redoRef.current.length)
		scheduleSave()
	}, [scheduleSave])

	const redo = useCallback(() => {
		if (!redoRef.current.length || !planRef.current) return
		undoRef.current.push({ plan: JSON.stringify(planRef.current), frame: activeFrameRef.current })
		const step = redoRef.current.pop()!
		const restored: Plan = JSON.parse(step.plan)
		planRef.current = restored
		setPlan(restored)
		setActiveFrame(step.frame)
		setUndoCount(undoRef.current.length)
		setRedoCount(redoRef.current.length)
		scheduleSave()
	}, [scheduleSave])

	const collectMainItems = (draft: Plan) => {
		const existing = new Map<string, FrameItem>()
		for (const f of draft.frames) {
			for (const x of f.items) existing.set(x.id, x)
		}
		return existing
	}

	const collectBurstItems = (draft: Plan) => {
		const existing = new Map<string, FrameItem>()
		for (const x of allBurstItems(draft.burst)) existing.set(x.id, x)
		return existing
	}

	const detachFromMain = (draft: Plan, ids: string[]) => {
		const set = new Set(ids)
		for (const f of draft.frames) {
			const before = f.items.length
			f.items = f.items.filter(x => !set.has(x.id))
			if (f.items.length !== before) delete f.done
		}
	}

	const detachFromBurst = (draft: Plan, ids: string[], group: "main" | "closing" | "all" = "all") => {
		const set = new Set(ids)
		const norm = normalizeBurst(draft.burst)
		const lists = group === "main" ? [norm.frames] : group === "closing" ? [norm.closing] : [norm.frames, norm.closing]
		for (const list of lists) {
			for (const card of list) {
				const before = card.items.length
				card.items = card.items.filter(x => !set.has(x.id))
				if (card.items.length !== before) delete card.done
				if (card.items.length === 1) delete card.layout
			}
		}
		if (group === "main" || group === "all") norm.frames = norm.frames.filter(c => c.items.length > 0)
		if (group === "closing" || group === "all") norm.closing = norm.closing.filter(c => c.items.length > 0)
		draft.burst = norm
	}

	const detachFromExcluded = (draft: Plan, ids: string[]) => {
		const set = new Set(ids)
		draft.excluded = draft.excluded.filter(id => !set.has(id))
	}

	const placeItems = useCallback(
		(ids: string[], dest: FrameKey, insertBeforeIdx?: number) => {
			const uniqueIds = [...new Set(ids)]
			if (!uniqueIds.length) return
			setSelected(new Set())
			if (dest === BURST || dest === CLOSING) {
				const group = dest === CLOSING ? "closing" : "main"
				const cur = planRef.current
				const curNorm = cur ? normalizeBurst(cur.burst) : null
				const existingIds = curNorm
					? new Set((group === "closing" ? curNorm.closing : curNorm.frames).flatMap(c => c.items.map(x => x.id)))
					: new Set<string>()
				const toAdd = insertBeforeIdx === undefined ? uniqueIds.filter(id => !existingIds.has(id)) : uniqueIds
				if (!toAdd.length) {
					toast(dest === CLOSING ? "Already in Closing Stack" : "Already in the burst")
					return
				}
				mutate(draft => {
					const existingBurst = collectBurstItems(draft)
					if (insertBeforeIdx !== undefined) detachFromBurst(draft, toAdd, group)
					detachFromExcluded(draft, toAdd)
					const norm = normalizeBurst(draft.burst)
					const newCards = toAdd.map(id => ({ items: [existingBurst.get(id) ?? { id }] }))
					if (group === "closing") {
						if (insertBeforeIdx !== undefined) norm.closing.splice(insertBeforeIdx, 0, ...newCards)
						else norm.closing.push(...newCards)
					} else if (insertBeforeIdx !== undefined) {
						norm.frames.splice(insertBeforeIdx, 0, ...newCards)
					} else {
						norm.frames = sortBurstCardsByDate([...norm.frames, ...newCards], byId)
					}
					draft.burst = norm
				})
				const prev = toAdd.length === 1 ? placement.get(toAdd[0]) : undefined
				const keptParts: string[] = []
				if (prev?.frame !== undefined) keptParts.push(`Frame ${pad(prev.frame + 1)}`)
				if (dest === BURST && prev?.inClosing) keptParts.push("Closing Stack")
				if (dest === CLOSING && prev?.inBurst) keptParts.push("Burst")
				const keptNote = keptParts.length ? ` (kept in ${keptParts.join(" & ")})` : ""
				toast(`${toAdd.length > 1 ? `${toAdd.length} items placed` : "Placed"} in ${namedSection(dest)}${keptNote}`, {
					action: { label: "Undo", onClick: undo }
				})
				return
			}
			const prevPlace = uniqueIds.length === 1 ? placement.get(uniqueIds[0]) : undefined
			mutate(draft => {
				while (draft.frames.length <= dest) draft.frames.push({ title: "", notes: "", items: [] })
				const existingMain = collectMainItems(draft)
				detachFromMain(draft, uniqueIds)
				detachFromExcluded(draft, uniqueIds)
				const mapped = uniqueIds.map(id => existingMain.get(id) ?? { id })
				const list = draft.frames[dest].items
				if (insertBeforeIdx !== undefined) list.splice(insertBeforeIdx, 0, ...mapped)
				else list.push(...mapped)
			})
			const keptNote = prevPlace?.inBurst && prevPlace.inClosing
				? " (kept in Burst & Closing Stack)"
				: prevPlace?.inBurst
					? " (kept in Burst)"
					: prevPlace?.inClosing
						? " (kept in Closing Stack)"
						: ""
			toast(`${uniqueIds.length > 1 ? `${uniqueIds.length} items placed` : "Placed"} in ${namedSection(dest)}${keptNote}`, {
				action: { label: "Undo", onClick: undo }
			})
		},
		[mutate, undo, byId, placement]
	)

	const insertFrameWithItems = useCallback(
		(ids: string[], insertAt: number) => {
			const uniqueIds = [...new Set(ids)]
			if (!uniqueIds.length) return
			setSelected(new Set())
			let createdIdx = insertAt
			mutate(
				draft => {
					const existingMain = collectMainItems(draft)
					detachFromMain(draft, uniqueIds)
					detachFromExcluded(draft, uniqueIds)
					const mapped = uniqueIds.map(id => existingMain.get(id) ?? { id })
					const at = Math.max(0, Math.min(draft.frames.length, insertAt))
					draft.frames.splice(at, 0, { title: "", notes: "", items: mapped })
					createdIdx = at
				},
				{ preserveFrameDone: true }
			)
			toast(`Created Frame ${pad(createdIdx + 1)} (${uniqueIds.length} ${uniqueIds.length === 1 ? "item" : "items"})`, {
				action: { label: "Undo", onClick: undo }
			})
		},
		[mutate, undo]
	)

	const handleMutateBurst = useCallback(
		(fn: (burst: NormalizedBurst) => void, skipHistory = false) => {
			mutate(
				draft => {
					const norm = normalizeBurst(draft.burst)
					fn(norm)
					draft.burst = norm
				},
				{ skipHistory }
			)
		},
		[mutate]
	)

	const handlePlaceInBurst = useCallback(
		(ids: string[], target: { group: "main" | "closing"; mode: "insert" | "pair"; idx?: number }) => {
			const uniqueIds = [...new Set(ids)]
			if (!uniqueIds.length) return
			const idSet = new Set(uniqueIds)
			setSelected(new Set())
			mutate(draft => {
				const existingBurst = collectBurstItems(draft)
				// Remember target card reference before detaching (in case one of the moved items was in another burst card)
				const preNorm = normalizeBurst(draft.burst)
				const preList = target.group === "main" ? preNorm.frames : preNorm.closing
				const targetCardMarker =
					target.mode === "pair" && target.idx !== undefined
						? preList[target.idx]?.items.find(x => !idSet.has(x.id))?.id
						: undefined

				detachFromBurst(draft, uniqueIds)
				detachFromExcluded(draft, uniqueIds)
				const norm = normalizeBurst(draft.burst)
				const dstList = target.group === "main" ? norm.frames : norm.closing
				const mapped = uniqueIds.map(id => existingBurst.get(id) ?? { id })

				if (target.mode === "pair") {
					const foundIdx = targetCardMarker
						? dstList.findIndex(c => c.items.some(x => x.id === targetCardMarker))
						: (target.idx ?? -1)
					if (foundIdx >= 0 && foundIdx < dstList.length) {
						dstList[foundIdx].items.push(...mapped)
						delete dstList[foundIdx].done
					} else {
						dstList.push({ items: mapped })
					}
				} else {
					const newCards = mapped.map(item => ({ items: [item] }))
					if (target.group === "main" && target.idx === undefined) {
						norm.frames = sortBurstCardsByDate([...norm.frames, ...newCards], byId)
					} else {
						const insertAt = Math.max(0, Math.min(dstList.length, target.idx ?? dstList.length))
						dstList.splice(insertAt, 0, ...newCards)
					}
				}
				draft.burst = norm
			})
			const destLabel = target.group === "closing" ? "Closing Stack" : "Main Burst"
			const keptFrame = uniqueIds.length === 1 ? placement.get(uniqueIds[0])?.frame : undefined
			const keptNote = keptFrame !== undefined ? ` (kept in Frame ${pad(keptFrame + 1)})` : ""
			toast(`${target.mode === "pair" ? `Paired into ${destLabel} card` : `Added to ${destLabel}`}${keptNote}`, {
				action: { label: "Undo", onClick: undo }
			})
		},
		[mutate, undo, byId, placement]
	)

	const unplaceItems = useCallback(
		(ids: string[], scope: UnplaceScope = "all") => {
			if (!ids.length) return
			const prevPlace = ids.length === 1 ? placement.get(ids[0]) : undefined
			setSelected(new Set())
			mutate(draft => {
				if (scope === "main" || scope === "all") detachFromMain(draft, ids)
				if (scope === "burst") detachFromBurst(draft, ids, "main")
				else if (scope === "closing") detachFromBurst(draft, ids, "closing")
				else if (scope === "all") detachFromBurst(draft, ids, "all")
			})
			const where =
				scope === "burst"
					? "burst"
					: scope === "closing"
						? "closing stack"
						: scope === "main"
							? "frame"
							: "timeline"
			const keptParts: string[] = []
			if (scope !== "main" && scope !== "all" && prevPlace?.frame !== undefined) {
				keptParts.push(`Frame ${pad(prevPlace.frame + 1)}`)
			}
			if (scope !== "burst" && scope !== "all" && prevPlace?.inBurst) keptParts.push("Burst")
			if (scope !== "closing" && scope !== "all" && prevPlace?.inClosing) keptParts.push("Closing Stack")
			const keptNote = keptParts.length ? ` (kept in ${keptParts.join(" & ")})` : ""
			toast(`Removed ${ids.length > 1 ? `${ids.length} items` : "item"} from ${where}${keptNote}`, {
				action: { label: "Undo", onClick: undo }
			})
		},
		[mutate, undo, placement]
	)

	const excludeItems = useCallback(
		(ids: string[]) => {
			const uniqueIds = [...new Set(ids)]
			if (!uniqueIds.length) return
			setSelected(new Set())
			mutate(draft => {
				detachFromMain(draft, uniqueIds)
				detachFromBurst(draft, uniqueIds)
				detachFromExcluded(draft, uniqueIds)
				draft.excluded.push(...uniqueIds)
			})
			toast(`Excluded ${uniqueIds.length > 1 ? `${uniqueIds.length} items` : "item"}`, {
				action: { label: "Undo", onClick: undo }
			})
		},
		[mutate, undo]
	)

	const moveFrame = useCallback(
		(from: number, at: number, where: "over" | "gap-before" | "gap-after") => {
			const to = at + (where === "gap-after" ? 1 : 0)
			if (where === "over" ? from === at : to === from || to === from + 1) return
			mutate(
				draft => {
					const frames = draft.frames
					if (from < 0 || from >= frames.length || at < 0 || at >= frames.length) return
					if (where === "over") {
						;[frames[from], frames[at]] = [frames[at], frames[from]]
						return
					}
					const [moving] = frames.splice(from, 1)
					const targetIdx = from < to ? to - 1 : to
					frames.splice(targetIdx, 0, moving)
				},
				{ preserveFrameDone: true }
			)
		},
		[mutate]
	)

	const handleReorderFrame = useCallback(
		(fromIdx: number, toIdx: number) => {
			if (fromIdx === toIdx) return
			mutate(
				draft => {
					if (fromIdx < 0 || fromIdx >= draft.frames.length || toIdx < 0 || toIdx >= draft.frames.length) return
					const [moved] = draft.frames.splice(fromIdx, 1)
					draft.frames.splice(toIdx, 0, moved)
				},
				{ preserveFrameDone: true }
			)
			setActiveFrame(cur => {
				if (typeof cur !== "number") return cur
				if (cur === fromIdx) return toIdx
				if (fromIdx < cur && toIdx >= cur) return cur - 1
				if (fromIdx > cur && toIdx <= cur) return cur + 1
				return cur
			})
		},
		[mutate]
	)

	const handleFrameOp = useCallback(
		(op: "earlier" | "later" | "insert" | "delete", idx: number) => {
			if (!planRef.current) return
			let nextFrame: FrameKey | null = idx
			mutate(
				draft => {
					const frames = draft.frames
					if (op === "earlier" && idx > 0) {
						;[frames[idx - 1], frames[idx]] = [frames[idx], frames[idx - 1]]
						nextFrame = idx - 1
					} else if (op === "later" && idx < frames.length - 1) {
						;[frames[idx + 1], frames[idx]] = [frames[idx], frames[idx + 1]]
						nextFrame = idx + 1
					} else if (op === "insert") {
						frames.splice(idx + 1, 0, { title: "", notes: "", items: [] })
						nextFrame = idx + 1
					} else if (op === "delete") {
						frames.splice(idx, 1)
						nextFrame = frames.length ? Math.min(idx, frames.length - 1) : null
					}
				},
				{ preserveFrameDone: true }
			)
			setActiveFrame(nextFrame)
		},
		[mutate]
	)

	const handleSetFrameDate = useCallback(
		(idx: number, date: string | undefined) => {
			mutate(draft => {
				const frame = draft.frames[idx]
				if (!frame) return
				if (date) frame.date = date
				else delete frame.date
			})
		},
		[mutate]
	)

	const handleUpdateText = useCallback(
		(key: FrameKey, field: "title" | "notes", value: string) => {
			const skip = textDirtyRef.current
			textDirtyRef.current = true
			mutate(
				draft => {
					if (key === BURST || key === CLOSING) {
						if (field === "notes") draft.burst.notes = value
					} else {
						draft.frames[key][field] = value
					}
				},
				{ skipHistory: skip }
			)
		},
		[mutate]
	)

	useEffect(() => {
		const resetDirty = () => {
			textDirtyRef.current = false
		}
		window.addEventListener("focusout", resetDirty)
		return () => window.removeEventListener("focusout", resetDirty)
	}, [])

	const handleSetLayout = useCallback(
		(idx: number, layoutKind: string) => {
			mutate(draft => {
				const f = draft.frames[idx]
				const prev = resolveLayout(f, byId)
				const next = { ...(f.layout ?? {}), kind: layoutKind }
				if (isBubbleLayout(layoutKind)) {
					const defaults = defaultBubbles(layoutKind)
					next.bubbles = defaults.map((d, i) => ({ ...d, ...(prev.bubbles[i] ?? {}) }))
				} else {
					delete next.bubbles
				}
				f.layout = next
			})
		},
		[mutate, byId]
	)

	const handleUpdateFocus = useCallback(
		(idx: number, slotIdx: number, focus: { x: number; y: number } | undefined) => {
			mutate(draft => {
				const item = draft.frames[idx]?.items[slotIdx]
				if (!item) return
				if (focus) item.focus = focus
				else delete item.focus
			})
		},
		[mutate]
	)

	const handleUpdateZoom = useCallback(
		(idx: number, slotIdx: number, zoom: number | undefined, skipHistory = false) => {
			mutate(
				draft => {
					const item = draft.frames[idx]?.items[slotIdx]
					if (!item) return
					if (zoom && zoom > 1) item.zoom = zoom
					else delete item.zoom
				},
				{ skipHistory }
			)
		},
		[mutate]
	)

	const handleUpdateExposure = useCallback(
		(idx: number, slotIdx: number, exposure: number | undefined, skipHistory = false) => {
			mutate(
				draft => {
					const item = draft.frames[idx]?.items[slotIdx]
					if (!item) return
					if (exposure && Math.abs(exposure) > 0.005) item.exposure = exposure
					else delete item.exposure
				},
				{ skipHistory }
			)
		},
		[mutate]
	)

	// Single undo step for resetting both focus and zoom on one clip.
	const handleResetClipFraming = useCallback(
		(idx: number, slotIdx: number) => {
			mutate(draft => {
				const item = draft.frames[idx]?.items[slotIdx]
				if (!item) return
				delete item.focus
				delete item.zoom
			})
		},
		[mutate]
	)

	const handleUpdateBubble = useCallback(
		(idx: number, bubbleIdx: number, bubble: BubbleConfig, layoutKind: string, allBubbles: BubbleConfig[], skipHistory = false) => {
			mutate(
				draft => {
					const f = draft.frames[idx]
					if (!f) return
					f.layout = {
						...(f.layout ?? {}),
						kind: layoutKind,
						bubbles: allBubbles.map((b, i) => (i === bubbleIdx ? bubble : b))
					}
				},
				{ skipHistory }
			)
		},
		[mutate]
	)

	// True 1-to-1 swap between slot 0 (Main) and slotIdx so untouched bubbles stay put.
	const handleSwapMain = useCallback(
		(idx: number, slotIdx: number) => {
			if (slotIdx <= 0) return
			mutate(draft => {
				const list = draft.frames[idx]?.items
				if (!list || slotIdx >= list.length) return
				;[list[0], list[slotIdx]] = [list[slotIdx], list[0]]
			})
		},
		[mutate]
	)

	const handleResetComposer = useCallback(
		(idx: number) => {
			mutate(draft => {
				const f = draft.frames[idx]
				if (!f) return
				for (const x of f.items) {
					delete x.focus
					delete x.zoom
				}
				if (f.layout && isBubbleLayout(f.layout.kind)) {
					f.layout.bubbles = defaultBubbles(f.layout.kind)
				}
			})
			toast("Reset crop focus, zoom, and bubble positions", { action: { label: "Undo", onClick: undo } })
		},
		[mutate, undo]
	)

	const handleReorderClip = useCallback(
		(key: FrameKey, fromIdx: number, toIdx: number) => {
			if (typeof key !== "number") return
			mutate(draft => {
				const list = draft.frames[key].items
				if (fromIdx < 0 || fromIdx >= list.length || toIdx < 0 || toIdx >= list.length) return
				const [moved] = list.splice(fromIdx, 1)
				list.splice(toIdx, 0, moved)
			})
		},
		[mutate]
	)

	const handleReplaceSlot = useCallback(
		(frameIdx: number, slotIdx: number, newItemId: string) => {
			const prevPlace = placement.get(newItemId)
			mutate(draft => {
				const f = draft.frames[frameIdx]
				if (!f) return
				const shown = f.items.filter(x => byId.has(x.id))
				const target = shown[slotIdx]
				if (!target || target.id === newItemId) return
				const existingMain = collectMainItems(draft)
				const targetId = target.id
				detachFromMain(draft, [newItemId])
				detachFromExcluded(draft, [newItemId])
				const realIdx = f.items.findIndex(x => x.id === targetId)
				if (realIdx === -1) return
				f.items[realIdx] = existingMain.get(newItemId) ?? { id: newItemId }
			})
			const notes: string[] = []
			if (prevPlace?.frame !== undefined && prevPlace.frame !== frameIdx) notes.push(`moved from Frame ${pad(prevPlace.frame + 1)}`)
			if (prevPlace?.inBurst) notes.push("kept in Burst")
			if (prevPlace?.inClosing) notes.push("kept in Closing Stack")
			const noteSuffix = notes.length ? ` (${notes.join(", ")})` : ""
			toast(`Replaced clip #${slotIdx + 1} in Frame ${pad(frameIdx + 1)}${noteSuffix}`, {
				action: { label: "Undo", onClick: undo }
			})
		},
		[mutate, byId, placement, undo]
	)

	const handleImportItem = useCallback(async (id: string): Promise<LibraryItem | null> => {
		const res = await fetch("/api/photos-picker/import-item", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ id })
		})
		const text = await res.text()
		let data: { item?: LibraryItem; error?: string } = {}
		try {
			data = JSON.parse(text)
		} catch {}
		if (!res.ok || !data.item) {
			const msg =
				res.status === 404
					? "Import API not available — restart `bun tools/organizer/server.ts` and reload."
					: data.error || text.trim() || `HTTP ${res.status}`
			throw new Error(msg)
		}
		const imported = data.item
		setItems(prev => {
			if (prev.some(x => x.id === imported.id)) return prev
			const next = [...prev, imported]
			next.sort((a, b) => a.date.localeCompare(b.date) || a.filename.localeCompare(b.filename))
			return next
		})
		setPickerReloadToken(t => t + 1)
		return imported
	}, [])

	const handleSetTrim = useCallback(
		(itemId: string, trim: { start: number; end: number } | undefined) => {
			mutate(draft => {
				const norm = normalizeBurst(draft.burst)
				const allLists = [...draft.frames.map(f => f.items), ...norm.frames.map(c => c.items), ...norm.closing.map(c => c.items)]
				for (const list of allLists) {
					const found = list.find(x => x.id === itemId)
					if (found) {
						if (trim) found.trim = trim
						else delete found.trim
						break
					}
				}
				draft.burst = norm
			})

			// Warn on every trim whose image count can't be spread evenly over its beat's 60fps frames.
			const cur = planRef.current
			const idx = cur?.frames.findIndex(f => f.items.some(x => x.id === itemId)) ?? -1
			const m = byId.get(itemId)
			if (!cur || idx < 0 || !m) return
			const timing = analyzeFrameTiming(cur.frames[idx], byId, idx)
			const clip = timing.clips.find(c => c.id === itemId)
			if (!clip?.cadence || clip.cadence.clean) {
				toast.dismiss("trim-cadence")
				return
			}
			const near = evenTrims(m, trim?.start ?? 0, timing.beat)
				.sort((a, b) => Math.abs(a.length - clip.rawDur) - Math.abs(b.length - clip.rawDur))
				.slice(0, 4)
				.sort((a, b) => a.length - b.length)
			toast.warning(`Frame ${pad(idx + 1)}: ${clip.cadence.images} images don't fit the ${clip.cadence.beatFrames}-frame beat evenly`, {
				id: "trim-cadence",
				description: `Even trims from this start: ${near.map(t => `${t.length.toFixed(2)}s (${t.images} images)`).join(", ")}`,
				duration: 8000
			})
		},
		[mutate, byId]
	)

	const handleSetStill = useCallback(
		(itemId: string, still: boolean) => {
			mutate(draft => {
				const norm = normalizeBurst(draft.burst)
				const allLists = [...draft.frames.map(f => f.items), ...norm.frames.map(c => c.items), ...norm.closing.map(c => c.items)]
				for (const list of allLists) {
					const found = list.find(x => x.id === itemId)
					if (found) {
						if (still) found.still = true
						else delete found.still
						break
					}
				}
				draft.burst = norm
			})
		},
		[mutate]
	)

	const handleSetInterpolate = useCallback(
		(itemId: string, interpolate: boolean) => {
			mutate(draft => {
				const found = draft.frames.flatMap(f => f.items).find(x => x.id === itemId)
				if (!found) return
				if (interpolate) found.interpolate = true
				else delete found.interpolate
			})
		},
		[mutate]
	)

	const handleToggleDone = useCallback(
		(idx: number) => {
			mutate(
				draft => {
					const f = draft.frames[idx]
					if (!f) return
					if (f.done) delete f.done
					else {
						f.done = true
						delete f.removedMedia
					}
				},
				{ preserveFrameDone: true }
			)
		},
		[mutate]
	)

	const handleDismissRemovedMedia = useCallback(
		(idx: number) => {
			mutate(
				draft => {
					const f = draft.frames[idx]
					if (!f) return
					delete f.removedMedia
				},
				{ preserveFrameDone: true }
			)
		},
		[mutate]
	)

	const handleRemoveFromLibrary = useCallback(
		async (ids: string[]) => {
			const uniqueIds = [...new Set(ids)]
			if (!uniqueIds.length || removingFromLibrary) return
			setRemovingFromLibrary(true)
			const toastId = toast.loading(
				`Removing ${uniqueIds.length === 1 ? "item" : `${uniqueIds.length} items`} from library…`
			)
			try {
				const res = await fetch("/api/library/remove", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ ids: uniqueIds })
				})
				const text = await res.text()
				let data: { removed?: string[]; albumRemoved?: boolean; albumWarning?: string; error?: string } = {}
				try {
					data = JSON.parse(text)
				} catch {}
				if (!res.ok) {
					const msg =
						res.status === 404
							? "Remove API not available — restart `bun tools/organizer/server.ts` and reload."
							: data.error || text.trim() || `HTTP ${res.status}`
					throw new Error(msg)
				}
				const removedSet = new Set(data.removed ?? uniqueIds)
				const removedNameById = new Map<string, string>()
				for (const id of removedSet) removedNameById.set(id, byId.get(id)?.filename ?? id)
				setItems(prev => prev.filter(x => !removedSet.has(x.id)))
				setSelected(prev => {
					const next = new Set(prev)
					for (const id of removedSet) next.delete(id)
					return next
				})
				setViewerId(cur => (cur && removedSet.has(cur) ? null : cur))
				mutate(
					draft => {
						for (const f of draft.frames) {
							const hit = f.items.filter(x => removedSet.has(x.id)).map(x => removedNameById.get(x.id) ?? x.id)
							if (!hit.length) continue
							f.items = f.items.filter(x => !removedSet.has(x.id))
							delete f.done
							f.removedMedia = [...new Set([...(f.removedMedia ?? []), ...hit])]
						}
						const norm = normalizeBurst(draft.burst)
						for (const list of [norm.frames, norm.closing]) {
							for (const card of list) {
								const hit = card.items.filter(x => removedSet.has(x.id)).map(x => removedNameById.get(x.id) ?? x.id)
								if (!hit.length) continue
								card.items = card.items.filter(x => !removedSet.has(x.id))
								delete card.done
								if (card.items.length === 1) delete card.layout
								if (card.items.length > 0) card.removedMedia = [...new Set([...(card.removedMedia ?? []), ...hit])]
							}
						}
						norm.frames = norm.frames.filter(c => c.items.length > 0)
						norm.closing = norm.closing.filter(c => c.items.length > 0)
						draft.burst = norm
						detachFromExcluded(draft, [...removedSet])
						if (draft.intro) {
							if (draft.intro.avatar?.itemId && removedSet.has(draft.intro.avatar.itemId)) delete draft.intro.avatar.itemId
							if (draft.intro.secondAlbum?.itemId && removedSet.has(draft.intro.secondAlbum.itemId)) delete draft.intro.secondAlbum.itemId
							for (const list of [draft.intro.highlights, draft.intro.recentDays]) {
								if (!list) continue
								for (const card of list) {
									if (card?.itemId && removedSet.has(card.itemId)) delete card.itemId
								}
							}
						}
					},
					{ skipHistory: true }
				)
				undoRef.current = []
				redoRef.current = []
				setUndoCount(0)
				setRedoCount(0)
				setPickerReloadToken(t => t + 1)
				if (data.albumWarning) {
					toast.warning(`Removed ${removedSet.size === 1 ? "item" : `${removedSet.size} items`} from local library`, {
						id: toastId,
						description: data.albumWarning
					})
				} else {
					toast.success(
						`Removed ${removedSet.size === 1 ? "item" : `${removedSet.size} items`} from library & ${year} Rewind album`,
						{ id: toastId }
					)
				}
			} catch (err) {
				toast.error(err instanceof Error ? err.message : "Failed to remove from library", { id: toastId })
			} finally {
				setRemovingFromLibrary(false)
			}
		},
		[removingFromLibrary, mutate, year, byId]
	)

	const handleSync = useCallback(async () => {
		setSyncing(true)
		try {
			await requireSavedPlan()
			const res = await fetch("/api/sync", { method: "POST" })
			let last = ""
			const reader = res.body?.pipeThrough(new TextDecoderStream()).getReader()
			if (reader) {
				for (let r = await reader.read(); !r.done; r = await reader.read()) {
					const lines = r.value
						.split("\n")
						.map(l => l.trim())
						.filter(Boolean)
					if (lines.length) {
						last = lines.at(-1) ?? last
						setSaveStatus(last)
					}
				}
			}
			await load()
			if (last) toast(last)
		} catch {
			toast.error("Sync with Photos failed")
		} finally {
			setSyncing(false)
		}
	}, [requireSavedPlan, load])

	const handleSelectClick = useCallback(
		(id: string, e: React.MouseEvent, visibleOrder: string[]) => {
			setSelected(prev => {
				const next = new Set(prev)
				if (e.detail > 1) return new Set([id])
				if (e.shiftKey && anchor) {
					const [a, b] = [visibleOrder.indexOf(anchor), visibleOrder.indexOf(id)].sort((x, y) => x - y)
					if (a !== -1 && b !== -1) visibleOrder.slice(a, b + 1).forEach(x => next.add(x))
					return next
				}
				if (next.has(id)) next.delete(id)
				else next.add(id)
				return next
			})
			setAnchor(id)
		},
		[anchor]
	)

	const browsingList = useMemo(() => {
		if (!plan) return []
		if (viewerFrame !== null) {
			const list =
				viewerFrame === BURST
					? normalizeBurst(plan.burst).frames.flatMap(c => c.items)
					: viewerFrame === CLOSING
						? normalizeBurst(plan.burst).closing.flatMap(c => c.items)
						: (plan.frames[viewerFrame]?.items ?? [])
			return list.map(x => x.id).filter(id => byId.has(id))
		}
		const excl = new Set(plan.excluded)
		return items
			.filter(i => {
				if (kind !== "all" && i.kind !== kind) return false
				if (filter === "unplaced") return !placement.has(i.id) && !excl.has(i.id)
				if (filter === "placed") return placement.has(i.id)
				if (filter === "excluded") return excl.has(i.id)
				return true
			})
			.map(i => i.id)
	}, [plan, viewerFrame, byId, items, kind, filter, placement])

	const closeViewer = useCallback(() => {
		const returnId = viewerId
		setViewerId(null)
		setViewerFrame(null)
		if (returnId) {
			requestAnimationFrame(() => {
				const el = document.querySelector<HTMLElement>(`[role="listbox"] [data-id="${returnId}"]`)
				if (el) {
					el.focus()
					el.scrollIntoView({ block: "nearest" })
				}
			})
		}
	}, [viewerId])

	// Capture-phase shortcuts while LightboxViewer is open so an underlying focused Library tile never swallows Space/Arrows.
	useEffect(() => {
		if (!viewerId) return
		const onViewerKeyDown = (e: KeyboardEvent) => {
			if (e.metaKey || e.ctrlKey || e.altKey) return
			const targetEl = e.target as HTMLElement | null
			if (targetEl?.matches("input, textarea, select")) return
			const inDialogControl = Boolean(targetEl?.closest('[role="dialog"] button, [role="dialog"] [role="slider"]'))
			const idx = browsingList.indexOf(viewerId)

			if (e.key === "Escape") {
				e.preventDefault()
				e.stopPropagation()
				closeViewer()
			} else if (e.key === " " && !inDialogControl) {
				e.preventDefault()
				e.stopPropagation()
				closeViewer()
			} else if (!inDialogControl && e.key === "ArrowRight" && idx < browsingList.length - 1) {
				e.preventDefault()
				e.stopPropagation()
				setViewerId(browsingList[idx + 1])
			} else if (!inDialogControl && e.key === "ArrowLeft" && idx > 0) {
				e.preventDefault()
				e.stopPropagation()
				setViewerId(browsingList[idx - 1])
			} else if (e.key === "Enter" && !inDialogControl) {
				e.preventDefault()
				e.stopPropagation()
				placeItems([viewerId], nextEmptyFrame)
			} else if (e.key.toLowerCase() === "b" && !inDialogControl) {
				e.preventDefault()
				e.stopPropagation()
				placeItems([viewerId], BURST)
			} else if (e.key.toLowerCase() === "x" && !inDialogControl) {
				e.preventDefault()
				e.stopPropagation()
				excludeItems([viewerId])
			}
		}
		window.addEventListener("keydown", onViewerKeyDown, true)
		return () => window.removeEventListener("keydown", onViewerKeyDown, true)
	}, [viewerId, browsingList, nextEmptyFrame, placeItems, excludeItems, closeViewer])

	// Global keyboard shortcuts (respecting defaultPrevented and interactive widgets like sliders/separators).
	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.defaultPrevented) return
			const targetEl = e.target as HTMLElement | null
			const typing = targetEl?.matches("input:not(.send), textarea, select")

			if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !targetEl?.matches("input, textarea")) {
				e.preventDefault()
				if (e.shiftKey) redo()
				else undo()
				return
			}
			if (typing) {
				if (e.key === "Escape" || (e.key === "Enter" && (targetEl as HTMLInputElement).type === "number")) {
					targetEl?.blur()
				}
				return
			}
			if (targetEl?.matches(".send")) return
			if (e.metaKey || e.ctrlKey || e.altKey) return
			if (introOpen || workspaceTab === "photos") return

			const inWidget = Boolean(targetEl?.closest('[role="slider"], [role="separator"], [role="menu"], [role="listbox"], [role="combobox"]'))
			const inButton = Boolean(targetEl?.closest("button, a, [role='button']"))

			if (viewerId) {
				const idx = browsingList.indexOf(viewerId)
				if (e.key === "Escape") {
					e.preventDefault()
					setViewerId(null)
					setViewerFrame(null)
				} else if (e.key === " " && !inButton && !inWidget) {
					e.preventDefault()
					setViewerId(null)
					setViewerFrame(null)
				} else if (!inWidget && e.key === "ArrowRight" && idx < browsingList.length - 1) {
					setViewerId(browsingList[idx + 1])
				} else if (!inWidget && e.key === "ArrowLeft" && idx > 0) {
					setViewerId(browsingList[idx - 1])
				} else if (e.key === "Enter" && !inButton && !inWidget) {
					e.preventDefault()
					placeItems([viewerId], nextEmptyFrame)
				} else if (e.key.toLowerCase() === "b" && !inButton) {
					placeItems([viewerId], BURST)
				} else if (e.key.toLowerCase() === "x" && !inButton) {
					excludeItems([viewerId])
				}
				return
			}

			if (e.key === "Escape") {
				if (libraryOpen) setLibraryOpen(false)
				else if (selected.size > 0) setSelected(new Set())
				else if (activeFrame !== null) setActiveFrame(null)
				return
			}

			// Suspend Frame Editor navigation shortcuts when the modal Library overlay is open on narrow screens.
			const overlayLibraryActive = libraryOpen && !isWideDesktop && activeFrame !== null

			if (!inWidget && !overlayLibraryActive && typeof activeFrame === "number" && planRef.current) {
				if (e.key === "ArrowLeft" && activeFrame > 0) {
					setActiveFrame(activeFrame - 1)
					return
				}
				if (e.key === "ArrowRight" && activeFrame < planRef.current.frames.length - 1) {
					setActiveFrame(activeFrame + 1)
					return
				}
			}

			if (selected.size > 0) {
				const selArr = [...selected]
				if (e.key === "Enter" && !targetEl?.matches("button")) {
					placeItems(selArr, activeFrame ?? nextEmptyFrame)
				} else if (e.key.toLowerCase() === "b") {
					placeItems(selArr, BURST)
				} else if (e.key.toLowerCase() === "x") {
					excludeItems(selArr)
				} else if (e.key === "Backspace" || e.key === "Delete") {
					unplaceItems(selArr)
				} else if (e.key === " " && selArr.length === 1 && !targetEl?.matches("button, input")) {
					e.preventDefault()
					setViewerFrame(null)
					setViewerId(selArr[0])
				}
			}
		}

		window.addEventListener("keydown", onKeyDown)
		return () => window.removeEventListener("keydown", onKeyDown)
	}, [introOpen, workspaceTab, viewerId, browsingList, libraryOpen, isWideDesktop, selected, activeFrame, nextEmptyFrame, undo, redo, placeItems, excludeItems, unplaceItems])

	if (!plan) {
		return <div className="flex h-full items-center justify-center text-xs text-muted-foreground">Loading Rewind Organizer…</div>
	}

	const filledCount = plan.frames.filter(f => f.items.length > 0).length
	const doneCount = plan.frames.filter(f => f.done).length
	const targetCount = plan.target ?? MAIN_BEATS.length
	const gap = filledCount - targetCount
	const unplacedCount = items.length - placement.size - plan.excluded.length
	const emptyFrameCount = plan.frames.filter(isBlankFrame).length

	const viewerItem = viewerId ? byId.get(viewerId) ?? null : null
	const viewerEntry = (() => {
		if (!viewerId) return null
		if (viewerFrame === BURST) return normalizeBurst(plan.burst).frames.flatMap(c => c.items).find(x => x.id === viewerId) ?? null
		if (viewerFrame === CLOSING) return normalizeBurst(plan.burst).closing.flatMap(c => c.items).find(x => x.id === viewerId) ?? null
		if (typeof viewerFrame === "number") return plan.frames[viewerFrame]?.items.find(x => x.id === viewerId) ?? null
		const at = placement.get(viewerId)
		if (!at) return null
		if (at.frame !== undefined) return plan.frames[at.frame]?.items.find(x => x.id === viewerId) ?? null
		if (at.inBurst || at.inClosing) return allBurstItems(plan.burst).find(x => x.id === viewerId) ?? null
		return null
	})()

	const libraryDrawerEl = (
		<LibraryPanel
			items={items}
			plan={plan}
			placement={placement}
			filter={filter}
			kind={kind}
			tileSize={tileSize}
			selected={selected}
			activeFrame={activeFrame}
			nextEmptyFrame={nextEmptyFrame}
			drawerMode
			onCloseDrawer={() => setLibraryOpen(false)}
			onFilterChange={f => {
				setFilter(f)
				setSelected(new Set())
			}}
			onKindChange={setKind}
			onTileSizeChange={setTileSize}
			onSelectClick={handleSelectClick}
			onClearSelection={() => setSelected(new Set())}
			onPlace={placeItems}
			onExclude={excludeItems}
			onUnplace={unplaceItems}
			onRemoveFromLibrary={setRemoveLibraryIds}
			removingFromLibrary={removingFromLibrary}
			onOpenViewer={id => {
				setViewerFrame(null)
				setViewerId(id)
			}}
		/>
	)

	const pickerUnsyncedTotal = pickerSummary ? pickerSummary.unsyncedAdded + pickerSummary.unsyncedRemoved : 0
	const pickerSyncBadge =
		pickerSummary && pickerUnsyncedTotal > 0
			? [
					pickerSummary.unsyncedAdded > 0 ? `+${pickerSummary.unsyncedAdded}` : "",
					pickerSummary.unsyncedRemoved > 0 ? `-${pickerSummary.unsyncedRemoved}` : ""
				]
					.filter(Boolean)
					.join(" / ")
			: null

	return (
		<TooltipProvider>
			<div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
				{introOpen ? (
					<IntroEditor
						plan={plan}
						year={year}
						items={items}
						byId={byId}
						hasCustomAvatar={hasCustomAvatar}
						avatarVersion={avatarVersion}
						saveStatus={saveStatus}
						canUndo={undoCount > 0}
						canRedo={redoCount > 0}
						initialMode={introMode}
						onBack={() => setIntroOpen(false)}
						onUndo={undo}
						onRedo={redo}
						onMutateIntro={handleMutateIntro}
						onAvatarUploaded={ver => {
							setHasCustomAvatar(true)
							setAvatarVersion(ver)
						}}
						onJumpToFrame1={() => {
							setIntroOpen(false)
							setActiveFrame(0)
						}}
						onOpenWatchIntro={() => {
							setWatchStartIdx(0)
							setWatchStartTime(0)
							watchRewind()
						}}
						onOpenExport={() => setExportOpen(true)}
					/>
				) : activeFrame !== null ? (
					/* FULL-SCREEN FRAME EDITOR STUDIO */
					<div className="relative flex min-h-0 flex-1 overflow-hidden">
						{libraryOpen && isWideDesktop && (
							<>
								<div style={{ width: panes.drawer }} className="flex h-full shrink-0">
									{libraryDrawerEl}
								</div>
								<ResizeHandle
									value={panes.drawer}
									min={280}
									max={520}
									defaultValue={DEFAULT_PANES.drawer}
									label="Resize media library drawer"
									onChange={drawer => setPanes(p => ({ ...p, drawer }))}
								/>
							</>
						)}

						{/* Below xl (1280px): real modal Dialog Sheet with focus trap & focus restoration */}
						{!isWideDesktop && (
							<DialogPrimitive.Root open={libraryOpen} onOpenChange={setLibraryOpen}>
								<DialogPrimitive.Portal>
									<DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/55 backdrop-blur-[1px]" />
									<DialogPrimitive.Content
										aria-describedby={undefined}
										onCloseAutoFocus={e => {
											e.preventDefault()
											libraryTriggerRef.current?.focus()
										}}
										className="fixed inset-y-0 left-0 z-50 h-full w-[360px] max-w-[85vw] border-r border-border bg-background shadow-2xl outline-none"
									>
										<DialogPrimitive.Title className="sr-only">Media Library</DialogPrimitive.Title>
										{libraryDrawerEl}
									</DialogPrimitive.Content>
								</DialogPrimitive.Portal>
							</DialogPrimitive.Root>
						)}

						<div className="min-w-0 flex-1">
							<FrameEditor
								plan={plan}
								year={year}
								frameKey={activeFrame}
								burstSelection={burstSelection}
								items={items}
								byId={byId}
								placement={placement}
								saveStatus={saveStatus}
								canUndo={undoCount > 0}
								canRedo={redoCount > 0}
								libraryOpen={libraryOpen}
								modalOverlayOpen={Boolean(viewerItem) || watchRewindOpen || exportOpen || (libraryOpen && !isWideDesktop)}
								libraryTriggerRef={libraryTriggerRef}
								railWidth={panes.rail}
								inspectorWidth={panes.inspector}
								onRailWidthChange={rail => setPanes(p => ({ ...p, rail }))}
								onInspectorWidthChange={inspector => setPanes(p => ({ ...p, inspector }))}
								onToggleLibrary={() => setLibraryOpen(v => !v)}
								onBack={() => {
									setActiveFrame(null)
									setLibraryOpen(false)
								}}
								onOpenIntro={() => {
									setActiveFrame(null)
									setLibraryOpen(false)
									setIntroMode("cards")
									setIntroOpen(true)
								}}
								onSelectFrame={setActiveFrame}
								onSelectBurst={setBurstSelection}
								onUndo={undo}
								onRedo={redo}
								onFrameOp={handleFrameOp}
								onReorderFrame={handleReorderFrame}
								onUpdateText={handleUpdateText}
								onSetFrameDate={handleSetFrameDate}
								onSetLayout={handleSetLayout}
								onUpdateFocus={handleUpdateFocus}
								onUpdateZoom={handleUpdateZoom}
								onUpdateExposure={handleUpdateExposure}
								onResetClipFraming={handleResetClipFraming}
								onUpdateBubble={handleUpdateBubble}
								onSwapMain={handleSwapMain}
								onResetComposer={handleResetComposer}
								onReorderClip={handleReorderClip}
								onDropMediaIntoFrame={(ids, k, idx) => placeItems(ids, k, idx)}
								onReplaceSlot={handleReplaceSlot}
								onImportItem={handleImportItem}
								onMutateBurst={handleMutateBurst}
								onPlaceInBurst={handlePlaceInBurst}
								onUnplace={unplaceItems}
								onSetTrim={handleSetTrim}
								onSetStill={handleSetStill}
								onSetInterpolate={handleSetInterpolate}
								onToggleDone={handleToggleDone}
								onDismissRemovedMedia={handleDismissRemovedMedia}
								onOpenViewer={(id, from) => {
									setViewerFrame(from)
									setViewerId(id)
								}}
								onOpenWatchRewind={opts => {
									setWatchStartIdx(opts?.frameIdx ?? 0)
									setWatchStartTime(opts?.startTime)
									watchRewind()
								}}
								onOpenExport={() => setExportOpen(true)}
							/>
						</div>
					</div>
				) : (
					/* PERSISTENT TOP-LEVEL WORKSPACE (2026 Photos | Board) */
					<>
						<header className="flex h-12 shrink-0 items-center gap-2.5 border-b border-border bg-card/90 px-4">
							<h1 className="text-sm font-semibold tracking-tight whitespace-nowrap">
								Rewind <span className="text-primary">{year}</span>
							</h1>

							<div className="h-4 w-px bg-border" />

							{/* Primary Workspace Tabs */}
							<div
								role="tablist"
								aria-label="Workspace"
								onKeyDown={e => {
									if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
										e.preventDefault()
										const next = workspaceTab === "photos" ? "board" : "photos"
										setWorkspaceTab(next)
										const target = e.currentTarget.querySelector<HTMLButtonElement>(`[data-tab="${next}"]`)
										target?.focus()
									}
								}}
								className="inline-flex rounded-lg border border-border bg-background p-0.5"
							>
								<button
									type="button"
									role="tab"
									data-tab="photos"
									tabIndex={workspaceTab === "photos" ? 0 : -1}
									aria-selected={workspaceTab === "photos"}
									onClick={() => setWorkspaceTab("photos")}
									className={cn(
										"pressable inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-primary",
										workspaceTab === "photos"
											? "bg-secondary text-foreground shadow-sm"
											: "text-muted-foreground hover:text-foreground"
									)}
								>
									<ImagePlus className={cn("h-3.5 w-3.5", workspaceTab === "photos" && "text-primary")} />
									<span>{year} Photos</span>
									{pickerUnsyncedTotal > 0 && (
										<span className="rounded-full bg-primary px-1.5 py-px font-mono text-[10px] font-bold text-primary-foreground tabular-nums">
											{pickerSyncBadge}
										</span>
									)}
								</button>
								<button
									type="button"
									role="tab"
									data-tab="board"
									tabIndex={workspaceTab === "board" ? 0 : -1}
									aria-selected={workspaceTab === "board"}
									onClick={() => setWorkspaceTab("board")}
									className={cn(
										"pressable inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-primary",
										workspaceTab === "board"
											? "bg-secondary text-foreground shadow-sm"
											: "text-muted-foreground hover:text-foreground"
									)}
								>
									<LayoutGrid className={cn("h-3.5 w-3.5", workspaceTab === "board" && "text-primary")} />
									<span>Board</span>
								</button>
							</div>

							{workspaceTab === "photos" ? (
								<>
									<div className="hidden min-w-0 flex-1 items-center gap-3 overflow-hidden text-xs text-muted-foreground md:flex">
										{pickerSummary && (
											<>
												<span className="rounded-md border border-border bg-background px-2 py-0.5 text-[11px] whitespace-nowrap">
													Album: <b className="font-medium text-foreground">{pickerSummary.albumName}</b>
												</span>
												<span className="whitespace-nowrap tabular-nums">
													<b className="font-semibold text-primary">{pickerSummary.inAlbumCount}</b> in album
													{pickerSummary.albumTotalCount > pickerSummary.inAlbumCount && (
														<span className="ml-1 text-[11px] opacity-75">({pickerSummary.albumTotalCount} total)</span>
													)}
												</span>
												<span className="whitespace-nowrap tabular-nums">
													<b className="font-semibold text-foreground">{pickerSummary.notInAlbumCount}</b> not in album
												</span>
												<span className="hidden whitespace-nowrap tabular-nums xl:inline">
													<b className="font-semibold text-foreground">{pickerSummary.totalCount}</b> in {year}
												</span>
											</>
										)}
									</div>

									<div className="flex-1 md:hidden" />

									<Tooltip>
										<TooltipTrigger asChild>
											<Button
												variant="ghost"
												size="icon-sm"
												disabled={Boolean(pickerSummary?.loading)}
												onClick={() => setPickerReloadToken(t => t + 1)}
												aria-label="Reload from Apple Photos"
											>
												<RefreshCw className={cn("h-3.5 w-3.5", pickerSummary?.loading && "animate-spin")} />
											</Button>
										</TooltipTrigger>
										<TooltipContent>Reload from Apple Photos</TooltipContent>
									</Tooltip>

									<Button
										variant={pickerUnsyncedTotal > 0 ? "default" : "secondary"}
										size="sm"
										disabled={syncing}
										onClick={async () => {
											await handleSync()
											setPickerReloadToken(t => t + 1)
										}}
									>
										<RefreshCw className={cn("h-3.5 w-3.5", syncing && "animate-spin")} />
										<span>{syncing ? "Syncing…" : "Sync to Organizer"}</span>
										{pickerSyncBadge && !syncing && (
											<span className="ml-0.5 rounded-full bg-black/20 px-1.5 py-px font-mono text-[10px] font-bold tabular-nums">
												{pickerSyncBadge}
											</span>
										)}
									</Button>

									{syncing && <span className="hidden text-[11px] text-muted-foreground lg:inline whitespace-nowrap">{saveStatus}</span>}
								</>
							) : (
								<>
									<div className="hidden min-w-0 flex-1 items-center gap-4 overflow-hidden text-xs text-muted-foreground md:flex">
										<span className="whitespace-nowrap tabular-nums">
											<b className="font-semibold text-foreground">{filledCount}</b>/{plan.frames.length} frames
										</span>
										<span className="whitespace-nowrap tabular-nums text-emerald-400">
											<b className="font-semibold">{doneCount}</b>/{plan.frames.length} done
										</span>
										<span className="hidden whitespace-nowrap tabular-nums xl:inline">
											<b className="font-semibold text-foreground">{placement.size}</b>/{items.length} placed
										</span>
										<span className="hidden whitespace-nowrap tabular-nums 2xl:inline">
											<b className="font-semibold text-foreground">{allBurstItems(plan.burst).length}</b> burst
										</span>
									</div>

									<div className="flex-1 md:hidden" />

									{/* Board Frames & Target Controls */}
									<div className="flex items-center gap-1.5">
										<span className="hidden text-[11px] text-muted-foreground xl:inline">Board</span>
										<div className="inline-flex items-center rounded-md border border-border bg-background p-0.5" title="Total frames currently on the board">
											<Tooltip>
												<TooltipTrigger asChild>
													<Button
														variant="ghost"
														size="icon-xs"
														onClick={() => {
															const last = plan.frames.at(-1)
															if (!last || !isBlankFrame(last)) {
																toast("The last frame has content. Delete it from its frame editor instead.")
																return
															}
															mutate(
																d => {
																	d.frames.pop()
																},
																{ preserveFrameDone: true }
															)
														}}
														aria-label="Remove last empty frame"
													>
														<Minus className="h-3 w-3" />
													</Button>
												</TooltipTrigger>
												<TooltipContent>Remove last empty frame</TooltipContent>
											</Tooltip>

											<input
												type="number"
												min={1}
												max={500}
												value={plan.frames.length}
												onChange={e => {
													const n = Math.min(500, Math.max(1, Math.floor(Number(e.target.value)) || 1))
													if (n === plan.frames.length) return
													const keep = Math.max(n, plan.frames.findLastIndex(f => !isBlankFrame(f)) + 1)
													if (keep > n) toast(`Frame ${keep} has content, so the board stops at ${keep}.`)
													mutate(
														d => {
															while (d.frames.length < n) d.frames.push({ title: "", notes: "", items: [] })
															d.frames.length = Math.max(keep, Math.min(d.frames.length, n))
														},
														{ preserveFrameDone: true }
													)
												}}
												aria-label="Board frame count"
												className="w-11 bg-transparent text-center font-mono text-xs text-foreground outline-none tabular-nums"
											/>

											<Tooltip>
												<TooltipTrigger asChild>
													<Button
														variant="ghost"
														size="icon-xs"
														onClick={() => mutate(d => d.frames.push({ title: "", notes: "", items: [] }), { preserveFrameDone: true })}
														aria-label="Add frame at end"
													>
														<Plus className="h-3 w-3" />
													</Button>
												</TooltipTrigger>
												<TooltipContent>Add empty frame at end</TooltipContent>
											</Tooltip>
										</div>

										{emptyFrameCount > 0 && (
											<Button variant="secondary" size="sm" onClick={() => setPruneConfirmOpen(true)}>
												<Trash2 className="h-3.5 w-3.5" />
												<span className="hidden sm:inline">Remove empty ({emptyFrameCount})</span>
											</Button>
										)}

										<div className="hidden items-center gap-1.5 text-xs text-muted-foreground lg:inline-flex">
											<label
												title="Final number of frames needed for the finished rewind"
												className="inline-flex items-center gap-1.5"
											>
												<span>Target</span>
												<input
													type="number"
													min={1}
													value={targetCount}
													onChange={e => {
														const t = Math.max(1, Math.floor(Number(e.target.value)) || 1)
														mutate(d => {
															d.target = t
														})
													}}
													className="w-12 rounded-md border border-border bg-background px-1.5 py-1 text-center font-mono text-xs text-foreground outline-none focus:border-primary tabular-nums"
												/>
											</label>
											<span
												className={cn(
													"rounded-md px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap tabular-nums",
													gap > 0
														? "bg-primary/15 text-primary"
														: gap < 0
															? "bg-muted text-muted-foreground"
															: "bg-emerald-500/15 text-emerald-400"
												)}
											>
												{gap > 0 ? `${gap} to cut` : gap < 0 ? `${-gap} to fill` : "On target"}
											</span>
										</div>
									</div>

									<div className="flex items-center gap-0.5">
										<Tooltip>
											<TooltipTrigger asChild>
												<Button variant="ghost" size="icon-sm" disabled={undoCount === 0} onClick={undo} aria-label="Undo">
													<Undo2 className="h-3.5 w-3.5" />
												</Button>
											</TooltipTrigger>
											<TooltipContent>Undo (⌘Z)</TooltipContent>
										</Tooltip>
										<Tooltip>
											<TooltipTrigger asChild>
												<Button variant="ghost" size="icon-sm" disabled={redoCount === 0} onClick={redo} aria-label="Redo">
													<Redo2 className="h-3.5 w-3.5" />
												</Button>
											</TooltipTrigger>
											<TooltipContent>Redo (⇧⌘Z)</TooltipContent>
										</Tooltip>
									</div>

									<Button
										variant="secondary"
										size="sm"
										onClick={() => {
											setWatchStartIdx(0)
											setWatchStartTime(undefined)
											watchRewind()
										}}
									>
										<Film className="h-3.5 w-3.5 text-primary" />
										<span className="hidden md:inline">Watch Rewind</span>
									</Button>

									<Button variant="default" size="sm" onClick={() => setExportOpen(true)}>
										<Download className="h-3.5 w-3.5" />
										<span className="hidden sm:inline">Export MP4</span>
									</Button>

									<span className="hidden min-w-[54px] text-right text-[11px] text-muted-foreground sm:inline">{saveStatus}</span>
								</>
							)}
						</header>

						{workspaceTab === "photos" ? (
							<YearPhotoPicker
								year={year}
								importedIds={importedIds}
								placement={placement}
								reloadToken={pickerReloadToken}
								onSummaryChange={setPickerSummary}
							/>
						) : (
							<main className="flex min-h-0 flex-1 overflow-hidden">
								{boardLibraryOpen ? (
									<>
										<div style={{ width: panes.boardLibrary }} className="flex min-w-[300px] max-w-[60vw] shrink-0">
											<LibraryPanel
												items={items}
												plan={plan}
												placement={placement}
												filter={filter}
												kind={kind}
												tileSize={tileSize}
												selected={selected}
												activeFrame={null}
												nextEmptyFrame={nextEmptyFrame}
												syncing={syncing}
												onCollapsePane={() => setBoardLibraryOpen(false)}
												onSync={handleSync}
												onOpenPicker={() => setWorkspaceTab("photos")}
												onFilterChange={f => {
													setFilter(f)
													setSelected(new Set())
												}}
												onKindChange={setKind}
												onTileSizeChange={setTileSize}
												onSelectClick={handleSelectClick}
												onClearSelection={() => setSelected(new Set())}
												onPlace={placeItems}
												onExclude={excludeItems}
												onUnplace={unplaceItems}
												onRemoveFromLibrary={setRemoveLibraryIds}
												removingFromLibrary={removingFromLibrary}
												onOpenViewer={id => {
													setViewerFrame(null)
													setViewerId(id)
												}}
											/>
										</div>
										<ResizeHandle
											value={panes.boardLibrary}
											min={300}
											max={680}
											defaultValue={DEFAULT_PANES.boardLibrary}
											label="Resize library panel"
											onChange={boardLibrary => setPanes(p => ({ ...p, boardLibrary }))}
										/>
									</>
								) : (
									/* Collapsed Left Pane Rail */
									<Tooltip>
										<TooltipTrigger asChild>
											<button
												type="button"
												onClick={() => setBoardLibraryOpen(true)}
												aria-label="Show media library panel"
												className="pressable group flex w-10 shrink-0 flex-col items-center gap-3 border-r border-border bg-card/45 py-3 text-muted-foreground transition-colors hover:bg-card hover:text-foreground cursor-pointer"
											>
												<PanelLeftOpen className="h-4 w-4 shrink-0" />
												{unplacedCount > 0 && (
													<span className="rounded-full bg-primary px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none text-primary-foreground tabular-nums">
														{unplacedCount}
													</span>
												)}
												<span className="[writing-mode:vertical-rl] rotate-180 text-[11px] font-medium tracking-wider uppercase opacity-75 group-hover:opacity-100">
													Library
												</span>
											</button>
										</TooltipTrigger>
										<TooltipContent side="right">Show Media Library</TooltipContent>
									</Tooltip>
								)}

								<FrameBoard
									plan={plan}
									year={year}
									items={items}
									byId={byId}
									hasCustomAvatar={hasCustomAvatar}
									avatarVersion={avatarVersion}
									nextEmptyFrame={nextEmptyFrame}
									onOpenIntro={(mode = "cards") => {
										setIntroMode(mode)
										setIntroOpen(true)
									}}
									onOpenFrame={(key, burstSel) => {
										if (burstSel) setBurstSelection(burstSel)
										else if (key === BURST) setBurstSelection({ group: "main", idx: 0 })
										else if (key === CLOSING) setBurstSelection({ group: "closing", idx: 0 })
										setActiveFrame(key)
									}}
									onPlace={placeItems}
									onInsertFrameWithItems={insertFrameWithItems}
									onMoveFrame={moveFrame}
									onMutateBurst={handleMutateBurst}
									onPlaceInBurst={handlePlaceInBurst}
								/>
							</main>
						)}
					</>
				)}

				{viewerItem && (
					<LightboxViewer
						item={viewerItem}
						entry={viewerEntry}
						placement={placement}
						plan={plan}
						browsingList={browsingList}
						viewerFrame={viewerFrame}
						nextEmptyFrame={nextEmptyFrame}
						onClose={closeViewer}
						onNavigate={setViewerId}
						onPlace={placeItems}
						onUnplace={unplaceItems}
						onSetTrim={handleSetTrim}
						onSetStill={handleSetStill}
					/>
				)}

				<AlertDialog
					open={Boolean(removeLibraryIds?.length)}
					onOpenChange={open => {
						if (!open) setRemoveLibraryIds(null)
					}}
				>
					<AlertDialogContent>
						<AlertDialogTitle>
							Remove {removeLibraryIds?.length === 1 ? "1 item" : `${removeLibraryIds?.length ?? 0} items`} from library?
						</AlertDialogTitle>
						<AlertDialogDescription>
							{(() => {
								const ids = removeLibraryIds ?? []
								const placedHit = ids.filter(id => placement.has(id)).length
								const placedNote =
									placedHit > 0
										? ` ${placedHit === 1 ? "1 item is" : `${placedHit} items are`} currently placed and will also be taken out of frames/burst.`
										: ""
								return `This removes ${ids.length === 1 ? "this item" : "these items"} from the organizer library, deletes local exports/previews, and removes ${ids.length === 1 ? "it" : "them"} from the "${year} Rewind" Apple Photos album.${placedNote} Originals stay untouched in Apple Photos.`
							})()}
						</AlertDialogDescription>
						<div className="mt-4 flex justify-end gap-2">
							<AlertDialogCancel asChild>
								<Button variant="secondary" size="sm">
									Cancel
								</Button>
							</AlertDialogCancel>
							<AlertDialogAction asChild>
								<Button
									variant="destructive"
									size="sm"
									onClick={() => {
										const ids = removeLibraryIds
										setRemoveLibraryIds(null)
										if (ids?.length) void handleRemoveFromLibrary(ids)
									}}
								>
									Remove from library
								</Button>
							</AlertDialogAction>
						</div>
					</AlertDialogContent>
				</AlertDialog>

				<AlertDialog open={pruneConfirmOpen} onOpenChange={setPruneConfirmOpen}>
					<AlertDialogContent>
						<AlertDialogTitle>Remove {emptyFrameCount} empty frames?</AlertDialogTitle>
						<AlertDialogDescription>
							All frames with items, titles, notes, or layouts will keep their order. You can undo this with ⌘Z.
						</AlertDialogDescription>
						<div className="mt-4 flex justify-end gap-2">
							<AlertDialogCancel asChild>
								<Button variant="secondary" size="sm">
									Cancel
								</Button>
							</AlertDialogCancel>
							<AlertDialogAction asChild>
								<Button
									variant="default"
									size="sm"
									onClick={() => {
										setPruneConfirmOpen(false)
										mutate(
											d => {
												d.frames = d.frames.filter(f => !isBlankFrame(f))
											},
											{ preserveFrameDone: true }
										)
									}}
								>
									Remove empty
								</Button>
							</AlertDialogAction>
						</div>
					</AlertDialogContent>
				</AlertDialog>

				<RewindPreviewModal
					open={watchRewindOpen}
					version={watchVersion}
					year={year}
					startFrameIdx={watchStartIdx}
					startTime={watchStartTime}
					onClose={() => setWatchVersion("")}
					onJumpToFrame={key => setActiveFrame(key)}
				/>

				<ExportModal
					open={exportOpen}
					year={year}
					frameCount={plan.frames.length}
					targetCount={targetCount}
					onClose={() => setExportOpen(false)}
					onFlushSave={requireSavedPlan}
					plan={plan}
				/>

				<Toaster />
			</div>
		</TooltipProvider>
	)
}

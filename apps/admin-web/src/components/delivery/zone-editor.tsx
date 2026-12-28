"use client";

import { ta } from "@toumun/i18n/admin";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent,
} from "react";
import { useRouter } from "next/navigation";
import { ArrowsOut, MapTrifold, PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import type { DeliveryLocality, DeliveryZoneRow } from "@toumun/contracts";
import { Button, cn, Field, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { money } from "@/lib/format";
import { SwitchButton } from "../notifications-ui";
import { toast } from "../toast";
import { Chip, Empty } from "../ui";
import {
  areaKm2,
  fitFrame,
  formatRing,
  nearestEdge,
  outlineAround,
  parseRing,
  selfIntersects,
  toPt,
  toXY,
  type Frame,
  type Pt,
} from "./geo";
import { paiseToRupees, rupeesToPaise } from "./shared";

const W = 640;
const H = 400;

/** The outline itself: click empty space to add a corner, drag a corner to move it, select + Delete to remove it. */
function OutlineCanvas({
  ring,
  onChange,
  localities,
  frame,
  selected,
  onSelect,
  describedBy,
}: {
  ring: Pt[];
  onChange: (ring: Pt[]) => void;
  localities: DeliveryLocality[];
  frame: Frame;
  selected: number | null;
  onSelect: (i: number | null) => void;
  describedBy: string;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<number | null>(null);
  const moved = useRef(false);

  const local = (e: { clientX: number; clientY: number }) => {
    const s = svg.current;
    const m = s?.getScreenCTM();
    if (!s || !m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: Math.max(0, Math.min(W, p.x)), y: Math.max(0, Math.min(H, p.y)) };
  };
  const xy = ring.map((p) => toXY(frame, p));

  function onBackground(e: PointerEvent<SVGRectElement>) {
    if (e.button !== 0) return;
    const p = local(e);
    if (!p) return;
    const pt = toPt(frame, p.x, p.y);
    if (ring.length >= 200) return;
    const at = ring.length < 3 ? ring.length - 1 : nearestEdge(xy, p.x, p.y);
    const next = [...ring.slice(0, at + 1), pt, ...ring.slice(at + 1)];
    onChange(next);
    onSelect(at + 1);
  }

  function nudge(i: number, dx: number, dy: number) {
    const a = xy[i]!;
    const pt = toPt(frame, Math.max(0, Math.min(W, a.x + dx)), Math.max(0, Math.min(H, a.y + dy)));
    onChange(ring.map((p, j) => (j === i ? pt : p)));
  }

  // Light grid: one line roughly every 500 m.
  const grid = useMemo(() => {
    const step = 0.005;
    const lines: { x1: number; y1: number; x2: number; y2: number }[] = [];
    const maxLng = frame.minLng + W / frame.kx;
    const minLat = frame.maxLat - H / frame.ky;
    for (let g = Math.ceil(frame.minLng / step) * step; g < maxLng; g += step) {
      const x = (g - frame.minLng) * frame.kx;
      lines.push({ x1: x, y1: 0, x2: x, y2: H });
    }
    for (let g = Math.ceil(minLat / step) * step; g < frame.maxLat; g += step) {
      const y = (frame.maxLat - g) * frame.ky;
      lines.push({ x1: 0, y1: y, x2: W, y2: y });
    }
    return lines;
  }, [frame]);

  return (
    <svg
      ref={svg}
      viewBox={`0 0 ${W} ${H}`}
      role="group"
      aria-label={ta("admin.delivery.zones.canvasLabel")}
      aria-describedby={describedBy}
      className="block h-auto w-full touch-none rounded-sm border border-line bg-[#f6f8fb] select-none"
      onPointerMove={(e) => {
        if (drag.current === null) return;
        const p = local(e);
        if (!p) return;
        moved.current = true;
        const i = drag.current;
        onChange(ring.map((q, j) => (j === i ? toPt(frame, p.x, p.y) : q)));
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
    >
      <rect x={0} y={0} width={W} height={H} fill="transparent" onPointerDown={onBackground} />
      {grid.map((g, i) => (
        <line key={i} {...g} stroke="#dfe5ee" strokeWidth={1} pointerEvents="none" />
      ))}
      {localities.map((l) => {
        const p = toXY(frame, l);
        return (
          <g key={l.id} pointerEvents="none">
            <circle
              cx={p.x}
              cy={p.y}
              r={4}
              fill={l.isExpress ? "#022A6D" : "#fff"}
              stroke="#022A6D"
              strokeWidth={1.5}
            />
            <text x={p.x + 7} y={p.y + 4} fontSize={11} fill="#3b4a63" className="font-sans">
              {l.name}
            </text>
          </g>
        );
      })}
      {xy.length >= 2 ? (
        <polygon
          points={xy.map((p) => `${p.x},${p.y}`).join(" ")}
          fill={xy.length >= 3 ? "rgb(2 42 109 / 0.12)" : "none"}
          stroke="#022A6D"
          strokeWidth={2}
          strokeLinejoin="round"
          pointerEvents="none"
        />
      ) : null}
      {xy.map((p, i) => (
        <circle
          key={i}
          cx={p.x}
          cy={p.y}
          r={selected === i ? 9 : 7}
          role="button"
          tabIndex={0}
          aria-label={ta("admin.delivery.zones.corner", {
            n: i + 1,
            lat: ring[i]!.lat.toFixed(5),
            lng: ring[i]!.lng.toFixed(5),
          })}
          aria-pressed={selected === i}
          fill={selected === i ? "#022A6D" : "#fff"}
          stroke="#022A6D"
          strokeWidth={2.5}
          className="cursor-grab outline-none focus-visible:stroke-[#f59e0b] active:cursor-grabbing"
          onPointerDown={(e) => {
            e.stopPropagation();
            (e.target as Element).setPointerCapture?.(e.pointerId);
            drag.current = i;
            moved.current = false;
            onSelect(i);
          }}
          onFocus={() => onSelect(i)}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 10 : 2;
            if (e.key === "ArrowLeft") nudge(i, -step, 0);
            else if (e.key === "ArrowRight") nudge(i, step, 0);
            else if (e.key === "ArrowUp") nudge(i, 0, -step);
            else if (e.key === "ArrowDown") nudge(i, 0, step);
            else if ((e.key === "Delete" || e.key === "Backspace") && ring.length > 3) {
              onChange(ring.filter((_, j) => j !== i));
              onSelect(null);
            } else return;
            e.preventDefault();
          }}
        />
      ))}
    </svg>
  );
}

function ZoneForm({
  zone,
  localities,
  onDone,
}: {
  zone: DeliveryZoneRow | null;
  localities: DeliveryLocality[];
  onDone: () => void;
}) {
  const router = useRouter();
  const id = useId();
  const town = localities.filter((l) => l.isExpress);
  const [ring, setRing] = useState<Pt[]>(zone?.ring ?? []);
  const [text, setText] = useState(formatRing(zone?.ring ?? []));
  const [textError, setTextError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [active, setActive] = useState(zone?.active ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [frame, setFrame] = useState<Frame>(() =>
    fitFrame([...(zone?.ring ?? []), ...localities], W, H),
  );

  const update = (next: Pt[]) => {
    setRing(next);
    setText(formatRing(next));
    setTextError(null);
  };
  const refit = (pts: Pt[]) => setFrame(fitFrame([...pts, ...localities], W, H));

  const crossing = selfIntersects(ring);
  const area = areaKm2(ring);
  const inside = useMemo(() => {
    if (ring.length < 3) return 0;
    // Ray casting on lng/lat is fine at town scale.
    const isIn = (p: Pt) => {
      let c = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i]!;
        const b = ring[j]!;
        if (
          a.lat > p.lat !== b.lat > p.lat &&
          p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng
        )
          c = !c;
      }
      return c;
    };
    return localities.filter(isIn).length;
  }, [ring, localities]);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const fee = rupeesToPaise(f.get("fee"));
    const minOrder = rupeesToPaise(f.get("min") || "0");
    const eta = Number(f.get("eta"));
    if (ring.length < 3) return setError(ta("admin.delivery.zones.needThree"));
    if (crossing) return setError(ta("admin.delivery.zones.crossing"));
    if (!Number.isFinite(fee) || fee < 0 || !Number.isFinite(minOrder) || minOrder < 0)
      return setError(ta("admin.delivery.amountError"));
    if (!Number.isInteger(eta) || eta < 10 || eta > 1440)
      return setError(ta("admin.delivery.zones.etaError"));
    setBusy(true);
    setError(null);
    try {
      await clientApi.admin.delivery.saveZone({
        ...(zone ? { id: zone.id } : {}),
        name: String(f.get("name") ?? "").trim(),
        ring,
        feePaise: fee,
        minOrderPaise: minOrder,
        etaMinutes: eta,
        active,
      });
      toast(zone ? ta("admin.delivery.zones.saved") : ta("admin.delivery.zones.added"));
      onDone();
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={save}
      className="flex flex-col gap-4 bg-navy-subtle/30 px-4 py-4"
      aria-labelledby={`${id}-t`}
    >
      <p id={`${id}-t`} className="text-body-sm font-semibold">
        {zone
          ? ta("admin.delivery.zones.editTitle", { name: zone.name })
          : ta("admin.delivery.zones.newTitle")}
      </p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Field id={`${id}-name`} label={ta("admin.delivery.zones.name")}>
          <input
            id={`${id}-name`}
            name="name"
            required
            minLength={2}
            maxLength={60}
            defaultValue={zone?.name ?? ""}
            placeholder={ta("admin.delivery.zones.namePlaceholder")}
            className={inputClass}
          />
        </Field>
        <Field id={`${id}-fee`} label={ta("admin.delivery.zones.fee")}>
          <RupeeInput id={`${id}-fee`} name="fee" value={paiseToRupees(zone?.feePaise ?? 0)} />
        </Field>
        <Field id={`${id}-min`} label={ta("admin.delivery.zones.minOrder")}>
          <RupeeInput id={`${id}-min`} name="min" value={paiseToRupees(zone?.minOrderPaise ?? 0)} />
        </Field>
        <Field id={`${id}-eta`} label={ta("admin.delivery.zones.eta")}>
          <div className="flex">
            <input
              id={`${id}-eta`}
              name="eta"
              inputMode="numeric"
              defaultValue={String(zone?.etaMinutes ?? 60)}
              className={cn(inputClass, "num rounded-r-none")}
            />
            <span className="inline-flex h-11 items-center rounded-r-sm border border-l-0 border-control bg-sunken px-3 text-body-sm text-ink-2">
              {ta("admin.delivery.zones.min")}
            </span>
          </div>
        </Field>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={!town.length}
              onClick={() => {
                const next = outlineAround(town);
                update(next);
                refit(next);
              }}
            >
              <MapTrifold size={16} aria-hidden /> {ta("admin.delivery.zones.aroundTown")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => refit(ring)}>
              <ArrowsOut size={16} aria-hidden /> {ta("admin.delivery.zones.fit")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={selected === null || ring.length <= 3}
              onClick={() => {
                if (selected === null) return;
                update(ring.filter((_, j) => j !== selected));
                setSelected(null);
              }}
            >
              <Trash size={16} aria-hidden /> {ta("admin.delivery.zones.removeCorner")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!ring.length}
              onClick={() => {
                update([]);
                setSelected(null);
              }}
            >
              {ta("admin.delivery.zones.clear")}
            </Button>
          </div>
          <OutlineCanvas
            ring={ring}
            onChange={update}
            localities={localities}
            frame={frame}
            selected={selected}
            onSelect={setSelected}
            describedBy={`${id}-how`}
          />
          <p id={`${id}-how`} className="mt-2 text-caption text-ink-3">
            {ta("admin.delivery.zones.how")}
          </p>
          <p
            className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-caption text-ink-2"
            aria-live="polite"
          >
            <span className="num">
              {ta("admin.delivery.zones.corners", { count: ring.length })}
            </span>
            <span className="num">
              {ta("admin.delivery.zones.areaApprox", { km2: area.toFixed(2) })}
            </span>
            <span className="num">
              {ta("admin.delivery.zones.localitiesInside", { count: inside })}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="inline-block size-2.5 rounded-full bg-navy" />
              {ta("admin.delivery.zones.legendTown")}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden
                className="inline-block size-2.5 rounded-full border-[1.5px] border-navy bg-white"
              />
              {ta("admin.delivery.zones.legendOther")}
            </span>
          </p>
          {crossing ? (
            <p role="alert" className="mt-2 text-body-sm font-medium text-danger">
              {ta("admin.delivery.zones.crossing")}
            </p>
          ) : null}
        </div>
        <Field
          id={`${id}-coords`}
          label={ta("admin.delivery.zones.coords")}
          hint={textError ? undefined : ta("admin.delivery.zones.coordsHint")}
          error={textError}
        >
          <textarea
            id={`${id}-coords`}
            value={text}
            rows={10}
            spellCheck={false}
            aria-describedby={textError ? `${id}-coords-error` : `${id}-coords-hint`}
            aria-invalid={textError ? true : undefined}
            onChange={(e) => {
              setText(e.target.value);
              const r = parseRing(e.target.value);
              if (r.badLine === null) {
                setRing(r.ring);
                setTextError(null);
              }
            }}
            onBlur={() => {
              const r = parseRing(text);
              if (r.badLine !== null)
                setTextError(ta("admin.delivery.zones.coordsBad", { line: r.badLine }));
              else refit(r.ring);
            }}
            className="font-mono w-full rounded-sm border border-control bg-surface px-3 py-2 text-body-sm hover:border-ink aria-invalid:border-danger"
          />
        </Field>
      </div>

      <div className="flex items-center gap-3">
        <SwitchButton id={`${id}-active`} checked={active} onChange={setActive} />
        <label htmlFor={`${id}-active`} className="text-body-sm">
          {ta("admin.delivery.zones.activeLabel")}
        </label>
      </div>
      {error ? (
        <p role="alert" className="rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" loading={busy}>
          {zone ? ta("admin.delivery.zones.save") : ta("admin.delivery.zones.add")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          {ta("admin.common.cancel")}
        </Button>
      </div>
    </form>
  );
}

export function RupeeInput({
  id,
  name,
  value,
  placeholder,
  describedBy,
}: {
  id: string;
  name: string;
  value?: string;
  placeholder?: string;
  describedBy?: string;
}) {
  return (
    <div className="flex">
      <span className="inline-flex h-11 items-center rounded-l-sm border border-r-0 border-control bg-sunken px-3 text-body-sm text-ink-2">
        ₹
      </span>
      <input
        id={id}
        name={name}
        inputMode="decimal"
        defaultValue={value}
        placeholder={placeholder}
        aria-describedby={describedBy}
        className={cn(inputClass, "num min-w-0 rounded-l-none")}
      />
    </div>
  );
}

/** Delivery zones (phase2plan.md 4.11): drawn outlines with their own fee, ETA and minimum order. */
export function ZoneEditor({
  zones,
  localities,
}: {
  zones: DeliveryZoneRow[];
  localities: DeliveryLocality[];
}) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (editing)
      box.current
        ?.querySelector<HTMLElement>(`[data-zone="${editing}"]`)
        ?.scrollIntoView({ block: "nearest" });
  }, [editing]);
  return (
    <div ref={box}>
      {zones.length === 0 && editing !== "new" ? (
        <Empty
          icon={<MapTrifold size={36} aria-hidden />}
          title={ta("admin.delivery.zones.empty")}
          body={ta("admin.delivery.zones.emptyBody")}
        />
      ) : null}
      <ul className="divide-y divide-line">
        {zones.map((z) =>
          editing === z.id ? (
            <li key={z.id} data-zone={z.id}>
              <ZoneForm zone={z} localities={localities} onDone={() => setEditing(null)} />
            </li>
          ) : (
            <li key={z.id} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-3">
              <div className="min-w-0 flex-1 basis-48">
                <p className="truncate text-body-sm font-medium">{z.name}</p>
                <p className="truncate text-caption text-ink-3">
                  {z.localityNames.length
                    ? z.localityNames.join(", ")
                    : ta("admin.delivery.zones.noLocalities")}
                </p>
              </div>
              <Chip tone={z.active ? "success" : "neutral"}>
                {z.active ? ta("admin.delivery.inUse") : ta("admin.delivery.off")}
              </Chip>
              <dl className="num grid grid-cols-3 gap-x-4 text-right text-caption max-sm:w-full max-sm:text-left">
                <div>
                  <dt className="text-ink-3">{ta("admin.delivery.zones.fee")}</dt>
                  <dd className="text-body-sm font-medium text-ink">
                    {z.feePaise ? money(z.feePaise) : ta("admin.delivery.free")}
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-3">{ta("admin.delivery.zones.minOrder")}</dt>
                  <dd className="text-body-sm text-ink">
                    {z.minOrderPaise ? money(z.minOrderPaise) : "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-3">{ta("admin.delivery.zones.eta")}</dt>
                  <dd className="text-body-sm text-ink">
                    {ta("admin.onTime.minutes", { mins: z.etaMinutes })}
                  </dd>
                </div>
              </dl>
              <button
                type="button"
                onClick={() => setEditing(z.id)}
                className="inline-flex h-9 items-center gap-1.5 rounded-sm px-3 text-body-sm text-navy hover:bg-navy-subtle"
                aria-label={ta("admin.delivery.zones.editFor", { name: z.name })}
              >
                <PencilSimple size={16} aria-hidden /> {ta("admin.delivery.change")}
              </button>
            </li>
          ),
        )}
      </ul>
      <div className="border-t border-line" data-zone="new">
        {editing === "new" ? (
          <ZoneForm zone={null} localities={localities} onDone={() => setEditing(null)} />
        ) : (
          <div className="px-4 py-3">
            <Button size="sm" variant="secondary" onClick={() => setEditing("new")}>
              <Plus size={16} aria-hidden /> {ta("admin.delivery.zones.add")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

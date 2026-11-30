"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Pencil, ExternalLink } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { ensureAnonymousSession } from "@/lib/supabase/anon-session";
import { useSessionInfo } from "@/lib/auth";
import { formatCurrency } from "@/lib/currency";
import { effectiveStatus, formatDimensions, getDisplayName } from "@/lib/items";
import PhotoCarousel from "@/components/PhotoCarousel";
import { useTopBar } from "@/components/TopBarContext";
import QuantityStepper from "@/components/QuantityStepper";
import InterestBadge from "@/components/InterestBadge";
import MyOfferBadge from "@/components/MyOfferBadge";
import StatusBadge from "@/components/StatusBadge";
import ConditionBadge from "@/components/ConditionBadge";
import PriorityBadge from "@/components/PriorityBadge";
import ReviewStatusBadge from "@/components/ReviewStatusBadge";
import TierBadge from "@/components/TierBadge";
import { BIG_TICKET_THRESHOLD, TIER_LABELS, getEffectiveTier, type TierOverride } from "@/lib/tier";
import type { Item, ItemLink, ItemPhoto } from "@/lib/types";

// Editor/Owner's choice for the tier: null is "Automático" (derived from
// the price), the other two pin it.
const TIER_CHOICES: { value: TierOverride | null; label: string }[] = [
  { value: null, label: "Automático" },
  { value: "equipo", label: TIER_LABELS.equipo },
  { value: "gangas", label: TIER_LABELS.gangas },
];

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  if (value == null || value === "") return null;
  return (
    <div>
      <p className="text-xs font-bold tracking-wide text-ink-soft uppercase">{label}</p>
      <p className="mt-0.5 text-sm text-ink">{value}</p>
    </div>
  );
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return <h2 className="mb-2 text-xs font-bold tracking-wide text-ink-soft uppercase">{children}</h2>;
}

export default function ItemDetail({ id }: { id: string }) {
  const supabase = createClient();
  const { role, loading: roleLoading } = useSessionInfo();

  const [item, setItem] = useState<Item | null>(null);
  // The top bar shows this article's name and ref# (with a back button)
  // instead of the brand while the page is open.
  // A sold article is hidden from visitors (see below), so its name and ref#
  // stay out of the bar too until the role check says the viewer is an admin.
  const hiddenFromVisitor = item?.status === "sold" && !role;
  useTopBar({
    title: item && !hiddenFromVisitor ? getDisplayName(item) : "Artículo",
    subtitle: hiddenFromVisitor ? null : (item?.ref_code ?? null),
    back: true,
  });
  const [photos, setPhotos] = useState<ItemPhoto[]>([]);
  const [links, setLinks] = useState<ItemLink[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [openingFactura, setOpeningFactura] = useState(false);
  const [tierBusy, setTierBusy] = useState(false);
  const [tierError, setTierError] = useState<string | null>(null);

  const [wishlistRowId, setWishlistRowId] = useState<string | null>(null);
  // How many lists the article was on when the page loaded, and whether
  // one of them was the viewer's own — the "Ya ofertaron" badge counts only
  // other people, and shouldn't flicker as they add/remove it themselves.
  const [listCount, setListCount] = useState(0);
  const [ownListAtLoad, setOwnListAtLoad] = useState(false);
  // The badge waits for the membership check below, or it would flash on
  // for a viewer whose own add is the only one.
  const [listChecked, setListChecked] = useState(false);
  // How many units the buyer wants of this article (saved on the list row).
  const [wishlistQty, setWishlistQty] = useState(1);
  const [wishlistBusy, setWishlistBusy] = useState(false);
  const [wishlistError, setWishlistError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      const [itemRes, photosRes, linksRes, countRes] = await Promise.all([
        // items_public (db/migrations/0006), not items directly — it
        // masks suggested_resale_price/asking_price_override to null
        // for anyone who isn't Editor/Owner, at the query level, not
        // just by hiding it in this component.
        supabase.from("items_public").select("*").eq("id", id).single(),
        supabase.from("item_photos").select("*").eq("item_id", id).order("sort_order"),
        supabase.from("item_links").select("*").eq("item_id", id).order("created_at"),
        supabase.from("item_wishlist_counts").select("bidder_count").eq("item_id", id).maybeSingle(),
      ]);
      if (cancelled) return;

      if (itemRes.error) {
        setError(itemRes.error.message);
        setLoading(false);
        return;
      }
      const loaded = itemRes.data as Item;
      setItem({ ...loaded, status: effectiveStatus(loaded) });
      setPhotos((photosRes.data ?? []) as ItemPhoto[]);
      setLinks((linksRes.data ?? []) as ItemLink[]);
      setListCount((countRes.data?.bidder_count as number | undefined) ?? 0);
      setError(null);
      setLoading(false);

      // Wishlist membership check — separate from the main load so a
      // slow/failed anonymous-session bootstrap never blocks the item
      // itself from showing.
      try {
        const userId = await ensureAnonymousSession();
        if (cancelled) return;
        const { data } = await supabase
          .from("wishlist_items")
          .select("id, quantity")
          .eq("user_id", userId)
          .eq("item_id", id)
          .maybeSingle();
        if (!cancelled) {
          setWishlistRowId(data?.id ?? null);
          setOwnListAtLoad(Boolean(data?.id));
          if (data?.quantity) setWishlistQty(data.quantity);
          setListChecked(true);
        }
      } catch {
        // Leave the button in its default "add" state — same graceful
        // degradation as the rest of the app when anonymous auth isn't
        // reachable.
        if (!cancelled) setListChecked(true);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [supabase, id]);

  // item-documents (0015) is a private bucket — item.factura_pdf is a
  // storage path, not a fetchable URL, so viewing it means signing a
  // short-lived URL on demand rather than a plain <a href>.
  async function handleViewFactura() {
    if (!item?.factura_pdf) return;
    setOpeningFactura(true);
    const { data } = await supabase.storage.from("item-documents").createSignedUrl(item.factura_pdf, 60);
    setOpeningFactura(false);
    if (data) window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  }

  // Editor/Owner only (the control isn't rendered for anyone else, and RLS
  // — "admins can update items", 0004 — refuses the write regardless). RLS
  // refusing an update doesn't raise an error, it just updates 0 rows, so
  // an empty result is treated as a failure too.
  async function handleTierChange(next: TierOverride | null) {
    if (!item || tierBusy || next === item.tier_override) return;
    const previous = item.tier_override;
    setTierBusy(true);
    setTierError(null);
    setItem((prev) => (prev ? { ...prev, tier_override: next } : prev));
    const { data, error } = await supabase.from("items").update({ tier_override: next }).eq("id", id).select("id");
    if (error || !data || data.length === 0) {
      setItem((prev) => (prev ? { ...prev, tier_override: previous } : prev));
      setTierError(error?.message ?? "No se pudo guardar la categoría.");
    }
    setTierBusy(false);
  }

  // Changing the quantity of an article already on the list saves it
  // straight away; before it's added it just sets what will be added.
  async function handleWishlistQty(next: number) {
    const previous = wishlistQty;
    setWishlistQty(next);
    if (!wishlistRowId) return;
    setWishlistError(null);
    const { error } = await supabase.from("wishlist_items").update({ quantity: next }).eq("id", wishlistRowId);
    if (error) {
      setWishlistQty(previous);
      setWishlistError(error.message);
    }
  }

  async function handleToggleWishlist() {
    setWishlistBusy(true);
    setWishlistError(null);
    try {
      const userId = await ensureAnonymousSession();
      if (wishlistRowId) {
        const { error } = await supabase.from("wishlist_items").delete().eq("id", wishlistRowId);
        if (error) throw error;
        setWishlistRowId(null);
      } else {
        let { data, error } = await supabase
          .from("wishlist_items")
          .upsert({ user_id: userId, item_id: id, quantity: wishlistQty }, { onConflict: "user_id,item_id" })
          .select("id")
          .single();
        if (error) {
          // The cached session can look locally valid (getSession()
          // returns it) while its underlying auth.users row is gone —
          // this insert then fails on the foreign key, not on auth.
          // Rather than surface that as a dead end, start a fresh
          // anonymous session and retry once before giving up.
          const freshUserId = await ensureAnonymousSession(true);
          ({ data, error } = await supabase
            .from("wishlist_items")
            .upsert({ user_id: freshUserId, item_id: id, quantity: wishlistQty }, { onConflict: "user_id,item_id" })
            .select("id")
            .single());
          if (error || !data) throw error ?? new Error("No se pudo actualizar tu lista.");
        }
        setWishlistRowId(data!.id);
      }
    } catch (err) {
      setWishlistError(err instanceof Error ? err.message : "No se pudo actualizar tu lista.");
    } finally {
      setWishlistBusy(false);
    }
  }

  if (loading) return <p className="p-4 text-sm text-ink-soft">Cargando...</p>;
  if (error) return <p className="p-4 text-sm text-red-600">Error: {error}</p>;
  if (!item) return null;
  // Visitors only see what is still available: a sold article (reached from an
  // old link, say) says so instead of showing the page. Editor/Owner still see
  // everything; the role check is awaited so an admin never sees the message.
  if (item.status === "sold") {
    if (roleLoading) return <p className="p-4 text-sm text-ink-soft">Cargando...</p>;
    if (!role) return <p className="p-4 text-sm text-ink-soft">Este artículo ya no está disponible.</p>;
  }

  const displayName = getDisplayName(item);
  // Units a buyer can still ask for: what hasn't been sold yet.
  const availableUnits = Math.max(0, item.quantity - (item.units_sold ?? 0));
  // Sold articles are read-only for buyers: no adding to the list, no
  // quantity, no bid. One already on someone's list can still be removed.
  const sold = item.status === "sold";
  const tier = getEffectiveTier(item);
  const wanted = !sold && listChecked && listCount - (ownListAtLoad ? 1 : 0) > 0;

  return (
    <div className="pb-8">
      {/* 1. Header */}
      <PhotoCarousel photos={photos} alt={displayName} />
      {/* The name and ref# live in the top bar (useTopBar above), so the
          body doesn't repeat them. */}
      <div className="px-3.5 pt-3">
        <div className="flex items-start justify-between gap-2">
          {/* Cantidad disponible + Estado — Revisión/Prioridad are
              Editor/Owner-only: items_public already nulls them out for
              anyone else, so the null check below is what actually hides
              them. */}
          <div className="flex flex-wrap items-center gap-2 pt-1.5">
            {item.quantity > 1 && <span className="text-sm text-ink-soft">Cantidad disponible: {availableUnits}</span>}
            <StatusBadge status={item.status} />
            {wanted && <InterestBadge />}
            {/* Live: appears the moment they tap "Agregar a mi lista". */}
            {!sold && wishlistRowId && <MyOfferBadge />}
            <TierBadge tier={tier} />
            {item.review_status && <ReviewStatusBadge status={item.review_status} />}
            {item.priority && <PriorityBadge priority={item.priority} />}
          </div>
          {role && (
            <Link
              href={`/items/${id}/editar`}
              className="flex h-10 shrink-0 items-center gap-1.5 rounded-md border border-line-strong bg-card px-3 text-sm font-medium text-ink"
            >
              <Pencil className="h-4 w-4" aria-hidden="true" />
              Editar
            </Link>
          )}
        </div>
        {/* Same masking as the badges above — internal_notes is never
            populated for a non-admin session. */}
        {item.internal_notes && <p className="mt-1.5 text-sm whitespace-pre-wrap text-ink-soft">{item.internal_notes}</p>}

        {/* Editor/Owner: pin the tier, or leave it on Automático (derived
            from the price). Buyers only see the tag above. */}
        {role && (
          <div className="mt-3">
            <p className="text-xs font-bold tracking-wide text-ink-soft uppercase">Categoría</p>
            <div role="group" aria-label="Categoría" className="mt-1.5 flex flex-wrap gap-2">
              {TIER_CHOICES.map((choice) => {
                const active = item.tier_override === choice.value;
                return (
                  <button
                    key={choice.label}
                    type="button"
                    onClick={() => handleTierChange(choice.value)}
                    disabled={tierBusy}
                    aria-pressed={active}
                    className={`h-9 rounded-full border px-3 text-[13px] font-medium disabled:opacity-50 ${
                      active ? "border-ink bg-ink text-white" : "border-line-strong bg-card text-ink"
                    }`}
                  >
                    {choice.label}
                  </button>
                );
              })}
            </div>
            {item.tier_override === null && (
              <p className="mt-1.5 text-xs text-ink-soft">
                Automático: más de {formatCurrency(BIG_TICKET_THRESHOLD)} es {TIER_LABELS.equipo}; hasta {formatCurrency(BIG_TICKET_THRESHOLD)} o sin
                precio es {TIER_LABELS.gangas}.
              </p>
            )}
            {tierError && <p className="mt-1.5 text-xs text-red-600">{tierError}</p>}
          </div>
        )}
      </div>

      {/* 2. Pricing */}
      <div className="mt-5 space-y-2 border-t border-line px-3.5 pt-4">
        <SectionHeading>Precio</SectionHeading>
        <div className="flex items-baseline gap-2">
          <p className="text-2xl font-bold text-ink">
            {item.asking_price != null ? formatCurrency(item.asking_price) : "Sin precio"}
          </p>
          {item.purchase_price != null && (
            <p className="text-sm text-ink-faint line-through">{formatCurrency(item.purchase_price)}</p>
          )}
          {item.discount_pct != null && (
            <span className="rounded-full border border-positive/30 bg-positive/10 px-2 py-0.5 text-xs font-bold text-positive">
              -{item.discount_pct}%
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3 pt-1">
          {/* Precio de compra original is deliberately not repeated here
              — it's already shown as the struck-through amount above. */}
          <Field label="Factura" value={item.has_factura == null ? null : item.has_factura ? "Sí" : "No"} />
          {/* Only ever populated for an Editor/Owner session — items_public
              nulls these out server-side for everyone else. */}
          <Field label="CFDI" value={item.factura_cfdi} />
          <Field
            label="PDF de la factura"
            value={
              item.factura_pdf ? (
                <button type="button" onClick={handleViewFactura} disabled={openingFactura} className="underline disabled:opacity-50">
                  {openingFactura ? "Abriendo..." : "Ver PDF"}
                </button>
              ) : null
            }
          />
          <Field label="Precio de referencia (mercado)" value={item.reference_price != null ? formatCurrency(item.reference_price) : null} />
          <Field label="Precio sugerido (investigación)" value={item.suggested_resale_price != null ? formatCurrency(item.suggested_resale_price) : null} />
        </div>
      </div>

      {/* 3. Description — same field grouping/order as the edit form's
          own Descripción section (Marca, Modelo, No. de serie, Área,
          Tipo, Ubicación, dimensiones, then free text). */}
      {(item.brand || item.model || item.serial_number || item.area || item.type || item.location || formatDimensions(item) || item.description) && (
        <div className="mt-5 space-y-3 border-t border-line px-3.5 pt-4">
          <SectionHeading>Descripción</SectionHeading>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Marca" value={item.brand} />
            <Field label="Modelo" value={item.model} />
            <Field label="No. de serie" value={item.serial_number} />
            <Field label="Área" value={item.area} />
            <Field label="Tipo" value={item.type} />
            <Field label="Ubicación" value={item.location} />
            <Field label="Dimensiones" value={formatDimensions(item)} />
          </div>
          {item.description && <p className="text-sm whitespace-pre-wrap text-ink">{item.description}</p>}
        </div>
      )}

      {/* 4. Condition */}
      {(item.condition_rating || item.years_in_use != null || item.condition_notes || item.maintenance_notes) && (
        <div className="mt-5 space-y-3 border-t border-line px-3.5 pt-4">
          <SectionHeading>Estado del artículo</SectionHeading>
          <div className="flex flex-wrap items-center gap-3">
            {item.condition_rating && <ConditionBadge rating={item.condition_rating} />}
            {item.years_in_use != null && <span className="text-sm text-ink-soft">{item.years_in_use} años de uso</span>}
          </div>
          {item.condition_notes && <p className="text-sm whitespace-pre-wrap text-ink">{item.condition_notes}</p>}
          {item.maintenance_notes && (
            <div>
              <p className="text-xs font-bold tracking-wide text-ink-soft uppercase">Mantenimiento</p>
              <p className="mt-0.5 text-sm whitespace-pre-wrap text-ink">{item.maintenance_notes}</p>
            </div>
          )}
        </div>
      )}

      {/* 5. Research */}
      {links.length > 0 && (
        <div className="mt-5 space-y-2 border-t border-line px-3.5 pt-4">
          <SectionHeading>Referencias</SectionHeading>
          <div className="space-y-1.5">
            {links.map((link) => (
              <a
                key={link.id}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 text-sm text-ink underline"
              >
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-ink-faint" aria-hidden="true" />
                {link.label || link.url}
              </a>
            ))}
          </div>
        </div>
      )}

      {/* Wishlist action — the only interactive element for a
          Viewer/Bidder; role !== null (Editor/Owner) still sees it too,
          nothing about being an admin excludes them from wishlisting. */}
      <div className="mt-6 px-3.5">
        {sold && <p className="mb-3 text-sm text-ink-soft">Este artículo ya se vendió.</p>}
        {!sold && availableUnits > 1 && (
          <div className="mb-3 flex items-center justify-between gap-3">
            <p className="text-sm text-ink">
              Cantidad <span className="text-ink-soft">(hasta {availableUnits})</span>
            </p>
            <QuantityStepper value={Math.min(wishlistQty, availableUnits)} max={availableUnits} onChange={handleWishlistQty} />
          </div>
        )}
        {(!sold || wishlistRowId) && (
          <button
            type="button"
            onClick={handleToggleWishlist}
            disabled={wishlistBusy}
            className={`flex h-12 w-full items-center justify-center rounded-md text-sm font-semibold disabled:opacity-50 ${
              wishlistRowId ? "border border-line-strong bg-card text-ink" : "bg-ink text-white"
            }`}
          >
            {wishlistBusy
              ? "Actualizando..."
              : wishlistRowId
                ? "Quitar de mi lista"
                : "Agregar a mi lista"}
          </button>
        )}
        {wishlistError && <p className="mt-2 text-sm text-red-600">{wishlistError}</p>}
      </div>
    </div>
  );
}

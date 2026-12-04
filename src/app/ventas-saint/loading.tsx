import { SectionSkeleton } from "@/components/section-skeleton";

// Esqueleto de «Ventas SAINT» (2/12/2026). Un `loading.tsx` no lee la sesión, así que no
// sabe si quien carga es gerencia o asesor: pinta el rail del asesor (sin las entradas de
// los paneles, falla cerrado) y la gerencia ve aparecer sus tres entradas al llegar la
// página, no al revés.
export default function Loading() {
  return <SectionSkeleton active="ventas-saint" rows={7} />;
}

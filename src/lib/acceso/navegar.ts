// ---------------------------------------------------------------------------
// Navegación COMPLETA del navegador (T3, plan "El CRM solo abre en las
// computadoras del negocio", 2/12/2026). `router.push` conserva el layout y el
// estado de React de la pantalla anterior; para salir de `/equipo` (o entrar a
// ella) hace falta recargar todo, para que nada ya pintado se quede a la vista
// y el proxy vuelva a decidir con la sesión y el equipo de ahora. Vive en un
// módulo aparte para poder reemplazarlo en los tests: jsdom no navega.
// ---------------------------------------------------------------------------

export function irA(url: string): void {
  window.location.replace(url);
}

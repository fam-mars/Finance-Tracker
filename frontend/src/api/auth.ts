/**
 * Wie zijn wij tegenover de backend?
 *
 * Vandaag: één gedeelde `X-Api-Key`, die met de rest van de bundle meegaat naar de browser.
 * Iedereen die de site laadt heeft hem — het is een drempel, geen authenticatie. Het
 * inlogscherm in `components/auth.tsx` is hetzelfde: de code en het wachtwoord staan in
 * `VITE_AUTH_*` en dus óók in de bundle. Dat verbergt de UI, niet de API. Zie ook T7 in
 * `docs/AGENT-TASKS.md`, dat dit al aankaartte.
 *
 * Straks: MarsPA Identity, met een echte per-gebruiker JWT die tenant en gebruiker
 * server-side vaststelt in plaats van dat de client zegt wie hij is.
 *
 * Deze module is de enige plek die die keuze kent. Registreert iemand een tokenbron via
 * {@link setAccessTokenProvider}, dan gaat er een bearer-token mee en verdwijnt de gedeelde
 * sleutel; doet niemand dat, dan blijft alles precies zoals het nu werkt. Zo is de overstap
 * één registratie op één plek, en geen zoektocht door elke fetch.
 *
 * Wat hier bewust nog níét staat is de OIDC-flow zelf (redirect, callback, token-verversing).
 * Die vraagt een dashboard-client in Keycloak om tegenaan te testen; hem blind schrijven zou
 * werk opleveren dat er goed uitziet en niet bewezen is.
 */

/** Levert een geldig access token, of null wanneer er (nog) geen sessie is. */
export type AccessTokenProvider = () => Promise<string | null> | string | null;

let accessTokenProvider: AccessTokenProvider | null = null;

/**
 * Registreert de tokenbron. Zodra dit gezet is stuurt elke aanroep een
 * `Authorization: Bearer`-header in plaats van de gedeelde sleutel.
 */
export function setAccessTokenProvider(provider: AccessTokenProvider | null): void {
  accessTokenProvider = provider;
}

/** Alleen voor tests: terug naar de begintoestand. */
export function resetAccessTokenProvider(): void {
  accessTokenProvider = null;
}

/**
 * De authenticatie-headers voor één aanroep.
 *
 * Een geregistreerd token wint van de gedeelde sleutel, en de twee worden nooit samen
 * gestuurd: dan zou een ingelogde gebruiker alsnog op de gedeelde sleutel kunnen leunen als
 * zijn sessie verlopen is, en zou niemand merken dat de nieuwe route stuk is.
 *
 * Levert de tokenbron niets op, dan gaat er geen `Authorization` mee en antwoordt de server
 * met 401 — beter dan stilletjes terugvallen op een sleutel die iedereen heeft.
 */
export async function authHeaders(apiKey: string): Promise<Record<string, string>> {
  if (accessTokenProvider) {
    const token = await accessTokenProvider();
    return token ? { Authorization: `Bearer ${token}` } : {};
  }

  return apiKey ? { "X-Api-Key": apiKey } : {};
}

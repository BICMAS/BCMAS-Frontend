/**
 * Opens a page with a full browser load instead of a client-side navigation. Use it after the
 * sign-in state changes: the client router may still hold the page as it was rendered for a
 * signed-out visitor (a redirect to /login), and a full load asks the server again with the new cookie.
 */
export function hardNavigate(href: string) {
  window.location.assign(href);
}

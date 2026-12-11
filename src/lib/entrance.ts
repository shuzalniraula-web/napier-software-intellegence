/**
 * The entrance animation belongs to opening Napier — a fresh tab, a bookmark,
 * a refresh — never to moving around inside it. This flag is module state, so
 * it lives exactly as long as the page's JavaScript: a full page load starts
 * a new one, and an in-app navigation (including the browser's back button
 * or the Napier wordmark link) keeps the same one. Going back to the dashboard
 * from a workspace therefore arrives quietly instead of replaying the intro.
 */
let navigatedThisPageLoad = false;

export const hasNavigatedThisPageLoad = () => navigatedThisPageLoad;

export const markNavigated = () => {
  navigatedThisPageLoad = true;
};

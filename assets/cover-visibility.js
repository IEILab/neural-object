const stage = document.querySelector('.opening-stage');

export function coverObscuresContent() {
  return !!stage?.classList.contains('is-covering-content');
}

export function onCoverVisibilityChange(callback) {
  stage?.addEventListener('covervisibilitychange', callback);
}

function ease(time, start, end) {
  const t = Math.max(0, Math.min(1, (time - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

export function installWorkspaceGuide(root) {
  const button = root.querySelector('.lab-guide');
  const pointer = button.querySelector('.lab-guide-pointer');
  const live = root.querySelector('.lab-live');
  const toolbar = root.querySelector('.lab-toolbar');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let cabinet, door, initialPose, aspect, lastStep = -1, time = 0;
  let departure;

  function enter(event) {
    // Keep the displayed pose, even if the next preview surface is still loading.
    if (cabinet?.ready) cabinet.setInferredPose(cabinet.state);
    button.hidden = true;
    toolbar.removeEventListener('click', useToolbar, true);
    if (event.currentTarget === button) {
      root.dataset.preview = 'overview';
      toolbar.inert = true;
    } else {
      root.removeAttribute('data-preview');
      live.inert = false;
    }
  }
  function useToolbar(event) {
    if (event.target.closest('button, input, label')) enter(event);
  }
  button.addEventListener('click', enter, {once: true});
  toolbar.addEventListener('click', useToolbar, true);

  return function updateGuide(dt, object, stage, focus) {
    if (root.dataset.preview === 'overview') {
      const {camera, controls, home} = stage;
      const now = performance.now();
      departure ??= {time: now, position: camera.position.clone(), target: controls.target.clone(), zoom: camera.zoom};
      const t = reducedMotion.matches ? 1 : ease(now - departure.time, 0, 900);
      camera.position.lerpVectors(departure.position, home.position, t);
      controls.target.lerpVectors(departure.target, home.target, t);
      camera.zoom = departure.zoom + (1 - departure.zoom) * t;
      camera.updateProjectionMatrix();
      controls.update();
      if (t === 1) {
        focus(null, false);
        root.removeAttribute('data-preview');
        live.inert = false;
        toolbar.inert = false;
        if (document.activeElement === document.body) stage.host.focus({preventScroll: true});
      }
      return;
    }
    if (button.hidden || !object.ready) return;
    if (!cabinet) {
      cabinet = object;
      door = cabinet.handleLabels.findIndex((label, i) => label === 'Door' && cabinet.canDrag(i));
      initialPose = {...cabinet.state};
    }
    if (aspect !== stage.camera.aspect) {
      aspect = stage.camera.aspect;
      // Leave space for the open door and its handle on portrait screens.
      stage.camera.zoom = 1 / Math.max(1.15, 1.36 / aspect);
      stage.camera.updateProjectionMatrix();
    }
    time = reducedMotion.matches ? 1.15 : (time + dt) % 6.2;
    const opening = ease(time, 1.25, 2.65) - ease(time, 3.45, 4.85);
    // The cabinet has eight recorded door poses from its initial angle to fully open.
    const step = Math.round(7 * opening);
    if (step !== lastStep) {
      lastStep = step;
      cabinet.setInferredPose({...initialPose, joint_0: initialPose.joint_0 + (Math.PI / 2 - initialPose.joint_0) * step / 7});
    }

    const point = cabinet.handles()[door].project(stage.camera);
    const approach = 1 - ease(time, .15, 1) + ease(time, 5.05, 5.85);
    const x = (point.x + 1) * .5 * stage.host.clientWidth + 36 * approach;
    const y = (1 - point.y) * .5 * stage.host.clientHeight + 27 * approach;
    pointer.style.transform = `translate(${x}px, ${y}px)`;
    pointer.classList.toggle('is-pressed', time >= 1.05 && time < 5);
    pointer.hidden = false;
  };
}

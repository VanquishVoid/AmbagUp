"use client";

import { useEffect, useRef } from "react";

// Heights at the left and right edges of cebu.webp, in percent. Cutting
// along the slanted perforations keeps every description with its amount.
const cuts = [[0, 0], [30.6, 45.5], [37, 50.8], [42.4, 56.6],
  [47.6, 62], [53.4, 67.6], [60.6, 78], [100, 100]];
const centers = [61, 64, 62, 59, 56, 54, 40].map((x, i) => {
  const [a, b] = cuts[i];
  const [c, d] = cuts[i + 1];
  return { x, y: (a + c) / 2 * (1 - x / 100) + (b + d) / 2 * x / 100 };
});

function ease(value: number, start: number, end: number) {
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

export default function ReceiptTransition() {
  const layer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sheet = layer.current!;
    const page = sheet.closest("main")!;
    const hero = page.querySelector<HTMLElement>(".hero")!;
    const original = page.querySelector<HTMLElement>(".paper")!;
    const down = hero.querySelector<HTMLElement>(".down")!;
    const stack = page.querySelector<HTMLElement>(".slips")!;
    const pieces = Array.from(sheet.children) as HTMLElement[];
    const slots = Array.from(stack.querySelectorAll<HTMLElement>(".slip-frame"));
    const faces = slots.map(slot => slot.firstElementChild as HTMLElement);
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;

    // Measure the stationary wrappers only on layout changes. The scroll
    // callback below never queries geometry or triggers a React render.
    function measure() {
      const source = sheet.getBoundingClientRect();
      const target = stack.getBoundingClientRect();
      const end = hero.getBoundingClientRect().bottom + window.scrollY;
      const start = Math.max(0, end - window.innerHeight);
      const dx = target.left + target.width / 2 - source.left - source.width / 2;
      const dy = target.top + target.height / 2 - source.top - source.height / 2;
      const rows = slots.map(slot => {
        const rect = slot.getBoundingClientRect();
        return {
          x: rect.left + rect.width / 2 - source.left,
          y: rect.top + rect.height / 2 - source.top,
          scale: slot.offsetWidth / (source.width * 0.57),
        };
      });
      let previous = -1;

      return () => {
        const p = motion.matches ? 1 : Math.max(0, Math.min(1, (window.scrollY - start) / (end - start)));
        if (previous === p) return;
        previous = p;
        const moving = p >= .18 && p < 1;
        const travelX = dx * ease(p, 0, .9);
        const travelY = dy * (p + (1 - p) * ease(p, .44, .85));
        const fade = 1 - ease(p, .01, .18);
        hero.style.setProperty("--float-opacity", String(motion.matches ? 1 : fade));
        down.style.pointerEvents = !motion.matches && fade === 0 ? "none" : "";
        original.style.translate = p < .18 ? `${travelX}px ${travelY}px` : "";
        sheet.style.visibility = moving ? "visible" : "hidden";
        original.style.visibility = moving ? "hidden" : "";
        stack.style.pointerEvents = p < .84 ? "none" : "";
        if (!moving) {
          faces.forEach(face => {
            face.style.opacity = p === 1 ? "1" : "0";
            face.style.transform = "";
          });
          return;
        }

        // Move the whole receipt across the section boundary. The torn
        // margins curl away first, leaving five printed strips in flight.
        // Use one shared spread so the upper rows cannot overtake the lower
        // ones. Only the flips are staggered, from the stay to the total.
        const spread = ease(p, .22, .7);
        pieces.forEach((piece, i) => {
          const { x, y } = centers[i];
          const row = rows[i - 1];
          if (!row) {
            const peel = ease(p, .18, .57);
            const direction = i === 0 ? -1 : 1;
            piece.style.opacity = String(1 - ease(p, .3, .56));
            piece.style.transform = `translate3d(${travelX}px,${travelY + direction * peel * source.height * .22}px,0)
              perspective(950px) rotateX(${direction * peel * 80}deg) rotate(${peel * 9}deg)`;
            return;
          }

          const delay = (i - 1) * .045;
          const turn = ease(p, .5 + delay, .8 + delay);
          const destX = row.x - source.width * x / 100;
          const destY = row.y - source.height * y / 100;
          const tx = travelX + (destX - travelX) * spread;
          const ty = travelY + (destY - dy) * spread;
          const face = faces[i - 1];
          piece.style.transform = `translate3d(${tx}px,${ty}px,0) perspective(950px)
            rotate(${-2 * i * spread}deg) rotateX(${-90 * Math.min(1, turn * 2)}deg)
            scale(${1 + (row.scale - 1) * spread})`;
          piece.style.opacity = turn < .5 ? "1" : "0";
          face.style.opacity = turn < .5 ? "0" : "1";
          face.style.transform = `translate(${tx - destX}px,${ty - destY}px)
            perspective(950px) rotateX(${Math.min(90, (1 - turn) * 180)}deg)`;
        });
      };
    }

    // A tab stop must never land on a folded, invisible control.
    function revealControls() {
      if (stack.style.pointerEvents === "none") {
        hero.nextElementSibling?.scrollIntoView({ behavior: "instant" });
      }
    }
    stack.addEventListener("focusin", revealControls);
    let draw = measure();
    function schedule() {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        draw();
      });
    }
    function refresh() {
      draw = measure();
      schedule();
    }
    const observer = new ResizeObserver(refresh);
    [hero, sheet, stack, ...slots].forEach(node => observer.observe(node));
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", refresh);
    motion.addEventListener("change", refresh);
    draw();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", refresh);
      motion.removeEventListener("change", refresh);
      stack.removeEventListener("focusin", revealControls);
      stack.style.pointerEvents = "";
      hero.style.removeProperty("--float-opacity");
      down.style.pointerEvents = "";
      original.style.translate = "";
      original.style.visibility = "";
      faces.forEach(face => { face.style.opacity = ""; face.style.transform = ""; });
    };
  }, []);

  return (
    <div className="receipt-flight" ref={layer}>
      {centers.map(({ x, y }, i) => {
        const [a, b] = cuts[i];
        const [c, d] = cuts[i + 1];
        return <div key={i} style={{
          clipPath: `polygon(0 ${a}%, 100% ${b}%, 100% ${d}%, 0 ${c}%)`,
          transformOrigin: `${x}% ${y}%`,
        }} />;
      })}
    </div>
  );
}

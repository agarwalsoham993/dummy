# Claude mascot notes

The mascot uses a 15 by 16 cell grid, with each cell 7 SVG units. The viewBox is `0 0 105 112`. The torso occupies cells x=2–12 and y=6–12 (77 by 49 units); arms occupy x=0–1 and x=13–14 at y=9–10. Four 7 by 14 legs begin at x=21, 35, 63 and 77, y=91. Their clip ends at ground y=105. The black ground shadow is 9 by 1 cells at x=21, y=105. All mascot pieces are rectangles, colored `#DE886D`, with black eyes. Artwork uses crisp edges.

## States

- **Idle:** holds still. Uneven blinks occur every 2.5 to 6.5 seconds; eye following and one-shot moves provide activity. There is no idle animation loop.
- **Listen:** leans left by 4 degrees over 0.22 seconds with `power2.out`, while the eyes look up and the legs bend slightly.
- **Think:** repeats a 1.1 second `sine.inOut` bob with a brief eye glance. Its loop stops on a state change.
- **Talk:** repeats a subtle 0.56 second `sine.inOut` bob and hand lift while an answer is typed. Its loop stops on a state change.
- **Sad:** lowers the body by 7 units and uses short 7 by 7 eyes.
- **Sleep:** holds a lowered pose with closed eyes. It has no blink or animation loop.

## Moves

- **Blink:** closes the eyes in 0.07 seconds with `power1.in`, then opens in 0.1 seconds with `power1.out`.
- **Hop:** crouches in 0.1 seconds with `power3.in`, rises 20 units over 0.42 seconds with `sine.out`, then lands in 0.2 seconds with `power3.in`. The hands overshoot for 0.05 seconds and settle over 0.16 seconds. The shadow shrinks and fades while airborne.
- **Look around:** shifts the eyes and leans the upper body over 0.4 seconds with `power2.out`, individually rotating and stretching the legs; then glances the other way and returns.
- **Sway:** rocks the upper body left and right, then settles. The sheet replay lasts 1.4 seconds with `sine.inOut` easing.
- **Celebrate:** stomps for eight 125 ms beats, then settles. Two mirrored pixel confetti bursts use offsets scaled to the new grid and stay inside the viewBox.
- **Annoyed:** flattens the eyes to 2 by 1 cell squints, drops the arms one cell and shakes the body left and right three times at 0.08 seconds per step with `steps(1)`, then restores the current state's eyes and arms.

Reduced motion suppresses animated actions, leaving static state poses. The sheet loads scripts from files to satisfy its self-only script policy.

## What I could not match

The reference article describes animation frames but does not publish complete mascot artwork or sprite drawings. The exact original silhouette and facial details beyond the grid hints cannot be verified. Celebrate uses generated rectangle confetti and transform-based stomps rather than individually illustrated frames.

# Brick Breaker

A Chrome extension that turns any website into a brick breaker game. The page elements *are* the bricks. Smash them.

## What happens

Click the extension icon and every visible DOM element on the page becomes a target. A ball launches, a paddle appears, and you start demolishing the internet one `<div>` at a time. Elements shrink, spin, and vanish on impact. Particle effects explode in the element's own color. The screen shakes. Synthesized 8-bit sound effects play for every hit, combo, and lost life. It is deeply satisfying.

Build up combos by destroying elements in rapid succession. Floating score text pops up with multipliers. A HUD tracks your score, combo streak, remaining lives, and how many elements are left standing.

When you run out of lives, the page is littered with the ghosts of dead `<div>`s. When you win, there's nothing left.

## Install

1. Clone or download this repo
2. Open `chrome://extensions` in Chrome
3. Enable **Developer mode** (top right)
4. Click **Load unpacked** and select this folder

## Play

1. Navigate to any website
2. Click the Brick Breaker icon in your toolbar
3. Click anywhere to launch the ball
4. Move your mouse to control the paddle
5. Press **ESC** to quit and restore the page

## Controls

| Input | Action |
|-------|--------|
| Mouse | Move paddle |
| Click | Launch ball / Restart |
| ESC | Quit and restore page |

## Details

- 3 lives per round
- Ball speed gradually increases
- Combo multiplier rewards fast consecutive hits
- All audio is synthesized in real-time via Web Audio API -- no asset files
- Elements are restored to their original state when you press ESC
- Works on (almost) any website

## License

MIT

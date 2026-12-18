// The card's drawings: small line-art scenes in the card's colour, animated
// by card.css. Drawn here rather than generated pictures: they stay crisp at
// any size, follow the colour of the prompt, and weigh nothing.
(function () {
  const S = (cls, inner) => `<svg viewBox="0 0 100 100" class="${cls}">${inner}</svg>`;
  const star = (x, y, r, cls) =>
    `<g class="${cls}"><path class="solid" d="M${x} ${y - r}L${x + r * 0.28} ${y - r * 0.28}L${x + r} ${y}L${x + r * 0.28} ${y + r * 0.28}L${x} ${y + r}L${x - r * 0.28} ${y + r * 0.28}L${x - r} ${y}L${x - r * 0.28} ${y - r * 0.28}Z"/></g>`;

  const ART = {
    eyes: S(
      'a-eyes',
      `<path class="ln thin dim" d="M8 86 L30 70 L44 79 L62 63 L92 86"/>
       <g class="eye"><path class="ln soft" d="M14 44 Q50 12 86 44 Q50 76 14 44Z"/>
         <g class="iris"><circle class="ln" cx="50" cy="44" r="12"/><circle class="solid" cx="50" cy="44" r="5"/></g></g>`
    ),
    far: S(
      'a-far',
      `<circle class="solid sun" cx="70" cy="34" r="9" style="opacity:.9"/>
       <path class="ln soft" d="M6 84 L32 52 L46 66 L62 46 L94 84Z"/>
       <path class="ln thin dim" d="M4 84 H96"/>
       <g class="bird"><path class="ln thin" d="M22 28 q5 -5 10 0 q5 -5 10 0"/></g>`
    ),
    neck: S(
      'a-neck',
      `<path class="ln soft" d="M18 92 Q20 68 50 66 Q80 68 82 92"/>
       <path class="ln" d="M50 66 V56"/>
       <g class="head"><circle class="ln soft" cx="50" cy="36" r="18"/><path class="ln thin" d="M44 42 q6 4 12 0"/>
         <circle class="solid" cx="43" cy="33" r="2.2"/><circle class="solid" cx="57" cy="33" r="2.2"/></g>`
    ),
    water: S(
      'a-water',
      `<defs><clipPath id="glass"><path d="M28 18 H72 L66 90 H34Z"/></clipPath></defs>
       <g clip-path="url(#glass)"><rect class="solid wat" x="20" y="38" width="60" height="56" style="opacity:.35"/></g>
       <path class="ln" d="M28 18 H72 L66 90 H34Z"/>
       <circle class="ln thin b1" cx="44" cy="80" r="2.6"/><circle class="ln thin b2" cx="56" cy="84" r="2"/><circle class="ln thin b3" cx="50" cy="78" r="1.6"/>`
    ),
    breathe: S(
      'a-breathe',
      `<circle class="ln thin dim" cx="50" cy="50" r="42"/>
       <circle class="ln thin ring2" cx="50" cy="50" r="38"/>
       <circle class="ln soft lung" cx="50" cy="50" r="30"/>
       <circle class="solid" cx="50" cy="50" r="4"/>`
    ),
    move: S(
      'a-move',
      `<circle class="ln soft" cx="50" cy="20" r="9"/>
       <path class="ln" d="M50 30 V62 M50 62 L38 90 M50 62 L62 90"/>
       <path class="ln armL" d="M48 36 L30 52"/>
       <path class="ln armR" d="M52 36 L70 52"/>
       <path class="ln thin dim" d="M20 92 H80"/>`
    ),
    workout: S(
      'a-workout',
      `<g class="body1"><circle class="ln soft" cx="50" cy="18" r="9"/>
         <path class="ln" d="M50 28 V52 M50 34 L26 40 M50 34 L74 40"/>
         <path class="ln thin" d="M20 36 V44 M80 36 V44"/></g>
       <g class="legs"><path class="ln" d="M50 54 L38 72 L42 90 M50 54 L62 72 L58 90"/></g>
       <path class="ln thin dim" d="M18 92 H82"/>`
    ),
    spark: S('a-spark', `${star(50, 50, 30, 'st')}<circle class="ln thin dim" cx="50" cy="50" r="40"/>`),
    reward: S(
      'a-reward',
      `<rect class="ln soft" x="22" y="48" width="56" height="40" rx="4"/>
       <path class="ln" d="M50 48 V88"/>
       <g class="lid"><rect class="ln soft" x="17" y="36" width="66" height="13" rx="3"/>
         <path class="ln thin" d="M50 36 C40 18 26 24 34 34 M50 36 C60 18 74 24 66 34"/></g>
       ${star(14, 18, 7, 's1')}${star(88, 22, 6, 's2')}${star(86, 66, 5, 's3')}`
    ),
    hourglass: S(
      'a-hourglass',
      `<path class="ln" d="M28 12 H72 M28 88 H72"/>
       <path class="ln" d="M32 12 C32 36 48 42 48 50 C48 58 32 64 32 88 M68 12 C68 36 52 42 52 50 C52 58 68 64 68 88"/>
       <path class="solid top" d="M38 24 H62 C60 34 52 40 50 44 C48 40 40 34 38 24Z" style="opacity:.55"/>
       <path class="solid bot" d="M50 66 C56 70 64 76 64 84 H36 C36 76 44 70 50 66Z" style="opacity:.55"/>
       <path class="ln thin flow" d="M50 46 V82"/>`
    ),
    bell: S(
      'a-bell',
      `<g class="bell"><path class="ln soft" d="M50 14 C30 14 28 36 28 52 C28 64 20 70 20 74 H80 C80 70 72 64 72 52 C72 36 70 14 50 14Z"/>
       <circle class="solid" cx="50" cy="82" r="6"/></g>
       <path class="ln thin dim" d="M12 40 q-6 10 0 20 M88 40 q6 10 0 20"/>`
    ),
    done: S('a-done', `<circle class="ln soft" cx="50" cy="50" r="38"/><path class="ln tick" d="M32 51 L45 64 L70 38" style="stroke-width:5"/>`),
    focus: S(
      'a-focus',
      `<circle class="ln thin dim r2" cx="50" cy="50" r="40"/><circle class="ln soft r1" cx="50" cy="50" r="27"/>
       <circle class="ln" cx="50" cy="50" r="13"/><circle class="solid" cx="50" cy="50" r="5"/>`
    ),
    gauge: S(
      'a-gauge',
      `<path class="ln soft" d="M12 70 A38 38 0 0 1 88 70Z"/>
       <path class="ln thin dim" d="M20 62 l6 -3 M50 34 v7 M80 62 l-6 -3"/>
       <path class="ln needle" d="M50 70 V42"/><circle class="solid" cx="50" cy="70" r="5"/>`
    ),
  };

  window.cardArt = (name) => ART[name] || ART.spark;
})();

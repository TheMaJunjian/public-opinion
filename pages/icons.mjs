// Decorative line icons. Labels live in the HTML beside each icon.
const lines = {
  external: '<path d="M6 18 18 6M7 6h11v11"/>',
  down: '<path d="M12 4v16m-7-7 7 7 7-7"/>',
  right: '<path d="M4 12h16m-7-7 7 7-7 7"/>',
  globe: '<circle cx="12" cy="12" r="9.2"/><ellipse cx="12" cy="12" rx="4" ry="9.2"/><path d="M3 12h18"/>',
  code: '<path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16"/>',
  list: '<path d="M8 5h13M8 12h13M8 19h13M3 5h.4M3 12h.4M3 19h.4"/>',
  map: '<circle cx="12" cy="5" r="2.6"/><circle cx="5" cy="18.5" r="2.6"/><circle cx="19" cy="18.5" r="2.6"/><path d="M12 8v4m-7 3.5V14q0-2 2-2h10q2 0 2 2v1.5"/>',
  reset: '<path d="M3 11a9 9 0 1 1 2.1 7M3 4v7h7"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
};
export const icon = name => `<svg class="icon i-${name}" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${lines[name]}</svg>`;

const drawings = [
  `<path d="M9 31V13q0-5 5-5h20q5 0 5 5v13q0 5-5 5H21l-10 8v-8Z" fill="#a6d8ba"/>
   <path d="M18 17h12m-12 6h8"/><path d="M27 47v-7q0-6 6-6h15q6 0 6 6v15l-8-4H33q-6 0-6-4Z" fill="#fffaf0"/>
   <circle cx="34" cy="43" r="1.1"/><circle cx="40" cy="43" r="1.1"/><circle cx="46" cy="43" r="1.1"/>
   <path d="m46 13 4-4m-3 11 7-1"/>`,
  `<path fill="#f6b939" d="M9 39v8c0 10 31 10 31 0v-8"/>
   <ellipse cx="24.5" cy="39" rx="15.5" ry="7" fill="#ffe49e"/>
   <path d="M9 30v8c0 10 31 10 31 0v-8" fill="#f6b939"/>
   <ellipse cx="24.5" cy="30" rx="15.5" ry="7" fill="#ffe49e"/>
   <path d="M17 38v5m6 5v6M43 5l1 3m8 1-3 3"/>
   <circle cx="40" cy="25" r="14" fill="#f7bd3a"/><circle cx="40" cy="25" r="10" fill="#ffdf88" stroke-width="1.3"/>
   <path d="m35 25 3 3 6-7"/>`,
  `<path d="M11 34a21 21 0 0 1 36-18l5 7m0-12v12H40M53 32a21 21 0 0 1-36 16l-5-7m0 12V41h12"/>
   <path d="M36 18 23 33h8l-3 13 14-17h-8z" fill="#fa895f"/>
   <path d="m12 11 3 3m-9 4 5 1m42 30 4 3"/>`,
];
export const drawing = i => `<svg class="drawing" aria-hidden="true" viewBox="0 0 64 64" width="60" height="60" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" fill="none">${drawings[i]}</svg>`;

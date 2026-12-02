// What's new: the history of changes people see in the app. Newest first.
// When you publish an update, add an entry at the top (and bump VERSION in sw.js).
export const CHANGES = [
  {
    version: '1.5', date: '2026-12-02', title: 'What’s new',
    items: [
      'This list of changes. A dot on the button means there’s something you haven’t seen yet.',
    ],
  },
  {
    version: '1.4', date: '2026-12-02', title: 'Pages are found automatically',
    items: [
      '<b>Straighten all</b> finds the page in every picture and straightens it in one tap.',
      'The corner screen finds the page as soon as it opens. Tap <b>Find page</b> to look again.',
      'Photos without a page in them are left as they are.',
    ],
  },
  {
    version: '1.3', date: '2026-12-02', title: 'Straighten photos of pages',
    items: [
      'Tap a picture in Convert to drag its 4 corners onto the edges of a page taken at an angle. It’s flattened into a neat rectangle when you convert.',
      'A magnifier shows the corner while you drag, so your finger doesn’t hide it.',
      '<b>Turn</b> rotates the photo, and <b>Whole</b> goes back to the full photo.',
    ],
  },
  {
    version: '1.2', date: '2026-12-02', title: 'HEIC photos work everywhere',
    items: [
      'iPhone-style HEIC photos now open in Chrome and on Android, not only in Safari.',
      'Photos that are really HEIC but named .jpg are recognised too.',
    ],
  },
  {
    version: '1.1', date: '2026-12-02', title: 'Install button',
    items: [
      '<b>Install app</b> at the top adds Convertly to your home screen, with steps for your phone or computer.',
      'Updates now always load fully, so old and new parts of the app can’t get mixed up.',
    ],
  },
  {
    version: '1.0', date: '2026-12-02', title: 'Convertly on the web',
    items: [
      '<b>Convert:</b> pictures to one PDF (or one per picture), JPEG, PNG or WEBP.',
      '<b>Edit:</b> crop, rotate, flip, light and colour, and filters.',
      '<b>PDF:</b> merge PDFs, and save PDF pages as pictures.',
      '<b>Video:</b> shrink and trim videos, make GIFs, and save the sound.',
      'Your files never leave your device, and it works offline once opened.',
    ],
  },
];

export const LATEST = CHANGES[0].version;

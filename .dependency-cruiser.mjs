/** Any package except @tauri-apps/*. pnpm nests packages, so the `.pnpm` segment is skipped too. */
const NON_TAURI_PACKAGE = '(?!@tauri-apps/|\\.pnpm/)[^/]+';

/**
 * The src/ layers and everything each one may import. A layer that is not listed under `mayImport`
 * is out of reach, so the graph stays acyclic and private data has no path into src/kb/.
 */
const layers = {
  domain: {
    mayImport: [],
    packages: ['ts-fsrs', 'zod'],
    fix: 'keep src/domain/ pure: take the value (data, `now`, `random`) as a function argument and let src/app/ do the I/O.',
  },
  i18n: {
    mayImport: [],
    packages: [],
    fix: 'pass values into translate() as placeholders instead of importing them.',
  },
  layout: {
    mayImport: ['domain'],
    packages: ['elkjs'],
    fix: 'src/layout/ only turns an Outline into coordinates: read the data and draw the result in src/app/.',
  },
  storage: {
    mayImport: ['domain'],
    packages: ['@tauri-apps/plugin-sql'],
    fix: 'src/storage/ only talks to the local SQLite file: move the other work to the layer that owns it and combine both in src/app/.',
  },
  secrets: {
    mayImport: [],
    packages: ['@tauri-apps/api'],
    fix: 'src/secrets/ only talks to the OS keychain: return an ApiKeySecret and let the caller in src/app/ or src/ai/ use it.',
  },
  kb: {
    mayImport: ['domain'],
    packages: ['@tauri-apps/plugin-fs'],
    fix: 'user data and API keys must not reach KB exports: have src/app/ build a Subject from publishable fields and pass it in.',
  },
  files: {
    mayImport: [],
    packages: ['@tauri-apps/api'],
    fix: 'src/files/ only talks to the native file dialogs: build the text to save, and read the text of a document, in src/app/ or src/domain/.',
  },
  ai: {
    mayImport: ['domain', 'secrets'],
    packages: [NON_TAURI_PACKAGE],
    fix: 'src/ai/ receives its input as arguments: read storage or KB content in src/app/ and pass it in.',
  },
  github: {
    mayImport: ['domain', 'secrets'],
    packages: ['@tauri-apps/plugin-http'],
    fix: 'src/github/ only sends finished contributions to GitHub: read drafts and subjects in src/app/ and pass them in.',
  },
  app: {
    mayImport: ['domain', 'i18n', 'layout', 'storage', 'secrets', 'kb', 'files', 'ai', 'github'],
    packages: ['react', 'react-dom'],
    fix: 'src/app/ composes layers: put the I/O, SDK or layout call in src/storage/, src/secrets/, src/kb/, src/files/, src/ai/, src/github/ or src/layout/ and call that.',
  },
};

const testFile = '\\.test\\.ts$';

const layerRules = Object.entries(layers).map(([name, { mayImport, packages, fix }]) => ({
  name: `${name}-imports`,
  comment: `src/${name}/ may only import ${describe(name, mayImport, packages)}. Fix: ${fix}`,
  severity: 'error',
  // The entry point src/main.tsx follows the rules of src/app/.
  from: { path: name === 'app' ? '^src/(?:app/|main\\.tsx$)' : `^src/${name}/`, pathNot: testFile },
  to: { pathNot: allowedPaths([name, ...mayImport], packages) },
}));

const testRules = Object.entries(layers).map(([name, { mayImport, packages, fix }]) => ({
  name: `${name}-test-imports`,
  comment: `Tests in src/${name}/ follow the layer's own import list plus vitest and src/testing/. Fix: ${fix}`,
  severity: 'error',
  from: { path: `^src/${name}/.*${testFile}` },
  to: { pathNot: allowedPaths([name, ...mayImport, 'testing'], [...packages, 'vitest']) },
}));

function allowedPaths(layerNames, packages) {
  return [
    ...layerNames.map((layer) => `^src/${layer}/`),
    ...packages.map((name) => `node_modules/${name}(?:/|$)`),
  ];
}

function describe(name, mayImport, packages) {
  const folders = [name, ...mayImport].map((layer) => `src/${layer}/`);
  const named = packages.map((item) => (item === NON_TAURI_PACKAGE ? 'non-Tauri packages' : item));
  return [...folders, ...named].join(', ');
}

export default {
  forbidden: [
    ...layerRules,
    ...testRules,
    {
      name: 'student-data-in-kb',
      comment:
        'Deadlines, tutor conversations and answers of tests belong to one student and must not reach KB exports. Fix: keep them in src/storage/ and combine them with subjects in src/app/.',
      severity: 'error',
      from: { path: '^src/(?:kb|domain/kb-contrib)/' },
      to: { path: '^src/domain/(?:organizer|tutor|open-test)/', reachable: true },
    },
    {
      name: 'private-layer-in-kb',
      comment:
        'Contributions are published, so their code must not reach the database, the keychain or the network, not even through another module. Fix: have src/app/ or src/github/ pass the drafts and base files in as arguments.',
      severity: 'error',
      from: { path: '^src/(?:kb|domain/kb-contrib)/' },
      to: { path: '^src/(?:storage|secrets|ai|github)/', reachable: true },
    },
    {
      name: 'course-material-in-kb',
      comment:
        'Course material belongs to its authors, and flashcards made from it stay on the device, so published files must not reach them. Fix: have src/app/ call studySetContribution in src/domain/kb-intake/ and pass its files to src/kb/.',
      severity: 'error',
      from: { path: '^src/(?:kb|domain/kb-contrib)/' },
      to: { path: '^src/domain/kb-intake/', reachable: true },
    },
    {
      name: 'ai-sdk-outside-ai',
      comment:
        'AI SDKs and HTTP clients send data off the device. Fix: add a function to src/ai/ that takes plain arguments, import the SDK there, and call it from src/app/.',
      severity: 'error',
      // src/github/ needs @tauri-apps/plugin-http; `github-imports` refuses everything else here.
      from: { pathNot: '^src/(?:ai|github)/' },
      to: {
        path: '(?:^|node_modules/)(?:openai|ai|@ai-sdk/|@anthropic-ai/|@google/gen|@mistralai/|@langchain/|langchain|cohere-ai|groq-sdk|ollama|axios|ky|got|undici|@tauri-apps/plugin-http)(?:/|$)',
      },
    },
    {
      name: 'layer-not-declared',
      comment:
        'Every module under src/ belongs to a declared layer. Fix: move the file into an existing layer, or declare the new one in .dependency-cruiser.mjs with its allowed imports.',
      severity: 'error',
      from: { path: '^src/' },
      to: { path: `^src/(?!(?:${Object.keys(layers).join('|')}|testing)/)` },
    },
    {
      name: 'test-helper-in-production',
      comment:
        'src/testing/ replaces real time, randomness and I/O. Fix: take the clock, random source or database as an argument and pass the real one from src/app/.',
      severity: 'error',
      from: { path: '^src/', pathNot: [testFile, '^src/testing/'] },
      to: { path: '^src/testing/' },
    },
    {
      name: 'circular-import',
      comment:
        'Modules in a cycle cannot be tested or moved on their own. Fix: move the part both modules need into a third module.',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'unresolved-import',
      comment:
        'This import does not resolve. Fix: correct the path, or add the package with `pnpm add`.',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'types', 'default'],
    },
  },
};

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'src');
const harnessPath = path.join(__dirname, 'test-harness.ts');

const jitiDefault = createJiti(import.meta.url, {
  alias: {
    '@/tests/harness': harnessPath,
    '@': srcDir,
  },
});

const jitiWithMockDb = createJiti(import.meta.url, {
  alias: {
    '@/tests/harness': harnessPath,
    '@/lib/database': path.join(__dirname, 'mock-database.ts'),
    '@': srcDir,
  },
});

async function main() {
  await jitiDefault.import(path.join(srcDir, 'lib', 'game-history.test.ts'));
  await jitiDefault.import(path.join(__dirname, 'othello-and-minimax.test.ts'));
  await jitiWithMockDb.import(path.join(__dirname, 'game-actions.test.ts'));
  await jitiWithMockDb.import(path.join(__dirname, 'durability-recovery.test.ts'));

  const harness = await jitiDefault.import(harnessPath);
  await harness.runRegisteredTests();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

interface TestCase {
  suite: string;
  name: string;
  fn: () => void | Promise<void>;
  beforeEachFns: Array<() => void | Promise<void>>;
}

interface HarnessState {
  suiteStack: string[];
  beforeEachStack: Array<Array<() => void | Promise<void>>>;
  registeredTests: TestCase[];
}

const GLOBAL_KEY = '__othelloDojoTestHarnessState';
const globalObj = globalThis as typeof globalThis & { [GLOBAL_KEY]?: HarnessState };

if (!globalObj[GLOBAL_KEY]) {
  globalObj[GLOBAL_KEY] = {
    suiteStack: [],
    beforeEachStack: [[]],
    registeredTests: [],
  };
}

const state = globalObj[GLOBAL_KEY];

export function describe(name: string, fn: () => void): void {
  state.suiteStack.push(name);
  state.beforeEachStack.push([]);
  try {
    fn();
  } finally {
    state.beforeEachStack.pop();
    state.suiteStack.pop();
  }
}

export function beforeEach(fn: () => void | Promise<void>): void {
  const current = state.beforeEachStack[state.beforeEachStack.length - 1];
  current.push(fn);
}

export function it(name: string, fn: () => void | Promise<void>): void {
  state.registeredTests.push({
    suite: state.suiteStack.join(' > ') || 'default',
    name,
    fn,
    beforeEachFns: state.beforeEachStack.flat(),
  });
}

export async function runRegisteredTests(): Promise<{ passed: number; failed: number }> {
  let passed = 0;
  let failed = 0;

  for (const tc of state.registeredTests) {
    try {
      for (const hook of tc.beforeEachFns) {
        await hook();
      }
      await tc.fn();
      passed += 1;
      console.log(`PASS  ${tc.suite} :: ${tc.name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL  ${tc.suite} :: ${tc.name}`);
      console.error(error);
    }
  }

  console.log(`\nTest summary: ${passed} passed, ${failed} failed (${state.registeredTests.length} total)`);
  if (failed > 0) {
    process.exitCode = 1;
  }
  return { passed, failed };
}

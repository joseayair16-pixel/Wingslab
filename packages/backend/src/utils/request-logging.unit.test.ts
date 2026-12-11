import { requestLifecycleLogLevel } from './request-logging';

test('keeps development request logs and retains production failures only', () => {
  expect(requestLifecycleLogLevel('development', 200)).toBe('info');
  expect(requestLifecycleLogLevel('production', 200)).toBeNull();
  expect(requestLifecycleLogLevel('production', 404)).toBe('warn');
  expect(requestLifecycleLogLevel('production', 500)).toBe('error');
});

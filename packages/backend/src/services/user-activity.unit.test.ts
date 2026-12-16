import { createUserActivityTracker, USER_ACTIVITY_WINDOW_MS } from '../../../shared/src/user-activity';

describe('actividad del usuario para vigencia de sesión', () => {
  it('no considera activo el tiempo transcurrido ni las peticiones sin interacción', () => {
    let time = 1000;
    const tracker = createUserActivityTracker(() => time);
    expect(tracker.isRecent()).toBe(false);
    time += USER_ACTIVITY_WINDOW_MS;
    expect(tracker.isRecent()).toBe(false);
    tracker.record();
    expect(tracker.isRecent()).toBe(true);
    time += USER_ACTIVITY_WINDOW_MS + 1;
    expect(tracker.isRecent()).toBe(false);
  });

  it('no considera reciente una interacción si el reloj retrocede', () => {
    let time = 1000;
    const tracker = createUserActivityTracker(() => time);
    tracker.record();
    time = 999;
    expect(tracker.isRecent()).toBe(false);
  });
});

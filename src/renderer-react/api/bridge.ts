/**
 * Electron lets only the message of an error through to the screens. The code
 * and the status would be lost, so both preload scripts answer `{ failed }`
 * instead of throwing, and it is thrown here.
 */
interface Failure {
  message: string;
  code?: string;
  statusCode?: number;
}

const failureOf = (answer: unknown): Failure | undefined => (answer as { failed?: Failure } | null | undefined)?.failed;

/** The bridge as the screens use it. `translate` is for the messages of errors. */
export function withErrors<Part extends object>(part: Part, translate: (message: string) => string = (m) => m): Part {
  return Object.fromEntries(Object.entries(part).map(([name, member]) => [
    name,
    typeof member !== 'function' ? withErrors(member, translate) : (...args: unknown[]) => {
      const answer = member(...args);
      if (typeof answer?.then !== 'function') return answer;
      return answer.then((value: unknown) => {
        const failure = failureOf(value);
        if (failure && Object.keys(value as object).length === 1) {
          throw Object.assign(new Error(translate(failure.message)), { code: failure.code, statusCode: failure.statusCode });
        }
        return value;
      });
    },
  ])) as Part;
}

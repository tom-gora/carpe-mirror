// NOTE: This is the most magic part I had to do serious study on promise chaining in js to understand
// patterns I googled and found on GH. Explained to the best of my abilities:
//

// cannot have cleanup and sync happen to run at any time as this might completley mess up db state
// chain  promises into a queue to run async work in a ordered sequence
let queue: Promise<void> = Promise.resolve();

// typed with generics so typescript does not complain as it knows the retun type is the same:
// a Promise of the same type that was passed in from previous link
export function runAsyncWorkInSequence<T>(
  async_func: () => Promise<T>,
): Promise<T> {
  const result = queue.then(() => async_func());
  // absorbing any otcome into undefined to the next promise to preserve the chain (so reject doesn't throw)
  // the work I am queueing doesn't care about returned values it just needs something
  // to run in sequence and explicit resolve/reject is needed so the next promise waits for prev completion
  // so just get unified undefined on any outcome
  queue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

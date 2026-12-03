// The injected payment callback lets the test count real handler calls.
export function handleReturn(events, issueRefund) {
  for (const event of events) {
    if (event === "质检通过") {
      issueRefund();
      return;
    }
  }
}

// English texts of the area «sync» (docs/03-arch.md, Languages). The German file has the same keys.
export const syncEn = {
  /**
   * Reasons the server refused an order, by the code `reasonOf` stores (F10.8); read when shown.
   * An entry stored with a German text from before keeps that text.
   */
  reasons: {
    weekendClosed: 'The weekend has been closed in the meantime.',
    expenseDeleted: 'The expense has been deleted in the meantime.',
    paymentDeleted: 'The payment has been deleted in the meantime.',
    settlementChanged: 'The settlement has changed in the meantime.',
    notParticipant: 'A person involved is no longer in the weekend.',
    forbidden: 'The permission for this is missing.',
    gone: 'The entry no longer exists on the server.',
    conflict: 'The entry no longer matches the state of the server.',
    rejected: 'The server did not accept the details.',
  },
};

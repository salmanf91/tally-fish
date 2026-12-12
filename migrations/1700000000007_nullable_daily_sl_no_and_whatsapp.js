/* eslint-disable camelcase */

/**
 * Migration: Allow nullable daily_sl_no (blank slip numbers) and add whatsapp_no to parties
 */

exports.shorthands = undefined;

exports.up = (pgm) => {
  // 1. Allow entries.daily_sl_no to be NULL (when operator leaves slip number blank)
  pgm.alterColumn('entries', 'daily_sl_no', {
    notNull: false,
  });

  // 2. Add whatsapp_no column to parties table
  pgm.addColumns('parties', {
    whatsapp_no: { type: 'varchar(25)', notNull: false },
  }, { ifNotExists: true });
};

exports.down = (pgm) => {
  pgm.dropColumns('parties', ['whatsapp_no'], { ifExists: true });
};

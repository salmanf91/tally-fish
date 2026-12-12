/* eslint-disable camelcase */

exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql('ALTER TABLE entry_boxes ADD COLUMN IF NOT EXISTS weight_kg NUMERIC(12, 2);');
};

exports.down = (pgm) => {
  pgm.sql('ALTER TABLE entry_boxes DROP COLUMN IF EXISTS weight_kg;');
};

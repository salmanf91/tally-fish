/* eslint-disable camelcase */

exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.addColumn('entry_boxes', {
    weight_kg: {
      type: 'numeric(12, 2)',
      notNull: false,
    },
  });
};

exports.down = (pgm) => {
  pgm.dropColumn('entry_boxes', 'weight_kg');
};

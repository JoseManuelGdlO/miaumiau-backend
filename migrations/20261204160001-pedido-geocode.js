'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('pedidos', 'lat', {
      type: Sequelize.DECIMAL(10, 8),
      allowNull: true,
    });
    await queryInterface.addColumn('pedidos', 'lng', {
      type: Sequelize.DECIMAL(11, 8),
      allowNull: true,
    });
    await queryInterface.addColumn('pedidos', 'place_id', {
      type: Sequelize.STRING(255),
      allowNull: true,
    });
    await queryInterface.addColumn('pedidos', 'geocode_precision', {
      type: Sequelize.ENUM('ROOFTOP', 'RANGE_INTERPOLATED', 'GEOMETRIC_CENTER', 'APPROXIMATE'),
      allowNull: true,
    });
    await queryInterface.addColumn('pedidos', 'coordenadas_verificadas', {
      type: Sequelize.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('pedidos', 'coordenadas_verificadas');
    await queryInterface.removeColumn('pedidos', 'geocode_precision');
    await queryInterface.removeColumn('pedidos', 'place_id');
    await queryInterface.removeColumn('pedidos', 'lng');
    await queryInterface.removeColumn('pedidos', 'lat');
  },
};

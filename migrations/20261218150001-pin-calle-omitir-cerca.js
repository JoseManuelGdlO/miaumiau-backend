'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('pedidos', 'pin_calle', {
      type: Sequelize.STRING(80),
      allowNull: true,
    });
    await queryInterface.addColumn('repartidores', 'puede_omitir', {
      type: Sequelize.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    });
    await queryInterface.addColumn('rutas_pedidos', 'aviso_cerca_en', {
      type: Sequelize.DATE,
      allowNull: true,
    });
    await queryInterface.sequelize.query(
      "ALTER TABLE rutas_pedidos MODIFY COLUMN estado_entrega ENUM('pendiente','en_camino','entregado','fallido','omitido') NOT NULL DEFAULT 'pendiente'",
    );
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(
      "UPDATE rutas_pedidos SET estado_entrega = 'pendiente' WHERE estado_entrega = 'omitido'",
    );
    await queryInterface.sequelize.query(
      "ALTER TABLE rutas_pedidos MODIFY COLUMN estado_entrega ENUM('pendiente','en_camino','entregado','fallido') NOT NULL DEFAULT 'pendiente'",
    );
    await queryInterface.removeColumn('rutas_pedidos', 'aviso_cerca_en');
    await queryInterface.removeColumn('repartidores', 'puede_omitir');
    await queryInterface.removeColumn('pedidos', 'pin_calle');
  },
};

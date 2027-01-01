/** Meta Commerce catalog feed / Graph API constants. */

const META_SYNC_STATUS = Object.freeze({
  PENDING: 'pending',
  SYNCED: 'synced',
  FAILED: 'failed',
  EXCLUDED: 'excluded',
});

const META_FEED_COLUMNS = Object.freeze([
  'id',
  'title',
  'description',
  'availability',
  'condition',
  'price',
  'link',
  'image_link',
  'brand',
  'google_product_category',
  'product_type',
  'sale_price',
  'additional_image_link',
  'color',
  'size',
  'item_group_id',
  'quantity_to_sell_on_facebook',
  'status',
]);

const META_GRAPH_API_DEFAULT_VERSION = 'v21.0';

module.exports = {
  META_SYNC_STATUS,
  META_FEED_COLUMNS,
  META_GRAPH_API_DEFAULT_VERSION,
};

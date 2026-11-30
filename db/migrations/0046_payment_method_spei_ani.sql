-- A third SPEI account: "SPEI - Ani" (spei_ani), next to SPEI - 8055 and
-- SPEI - PAS. It works exactly like those two, both as the method of a
-- payment and as an order's forma de pago. The four tables that carry a
-- method stay aligned, as in 0039 and 0043. Nothing existing changes: the
-- new constraints only add one more allowed value.
alter table sale_order_payments drop constraint sale_order_payments_method_check;
alter table sale_order_payments add constraint sale_order_payments_method_check
  check (method in ('efectivo', 'spei_8055', 'spei_pas', 'spei_ani', 'clip', 'en_especie'));

alter table sale_orders drop constraint sale_orders_payment_method_check;
alter table sale_orders add constraint sale_orders_payment_method_check
  check (payment_method in ('efectivo', 'spei_8055', 'spei_pas', 'spei_ani', 'clip', 'en_especie', 'por_pagar'));

alter table item_sales drop constraint item_sales_payment_method_check;
alter table item_sales add constraint item_sales_payment_method_check
  check (payment_method in ('efectivo', 'spei_8055', 'spei_pas', 'spei_ani', 'clip', 'en_especie'));

alter table item_sale_payments drop constraint item_sale_payments_method_check;
alter table item_sale_payments add constraint item_sale_payments_method_check
  check (method in ('efectivo', 'spei_8055', 'spei_pas', 'spei_ani', 'clip', 'en_especie'));

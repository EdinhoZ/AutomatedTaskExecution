# language: en
Feature: Continente shopping cart

  Scenario: Search and add a product to the cart
    Given navigate page="inicial"
    When search query="leite"
    And select first result
    And add to cart
    Then verify cart has "1"
    When click element="cart link"
    Then verify cart contains "Leite"

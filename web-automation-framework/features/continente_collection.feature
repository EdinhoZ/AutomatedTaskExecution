# language: en
Feature: Build a shopping list on Continente

  Scenario: Add four products to the same cart
    Given navigate page="inicial"
    When repeat for each
      """
      When search query="<product>"
      And select first result
      And add to cart
      Then verify cart has "<total>"

      Examples:
        | product      | total |
        | leite        | 1     |
        | pão de forma | 2     |
        | arroz        | 3     |
        | azeite       | 4     |
      """
    When click element="cart link"
    Then verify cart contains "Leite"
    And verify cart contains "Pão"
    And verify cart contains "Arroz"
    And verify cart contains "Azeite"

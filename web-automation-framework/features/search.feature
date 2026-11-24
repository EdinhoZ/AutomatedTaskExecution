# language: en

Feature: Content search

  Scenario: Search with results
    Given navigate page="pesquisa"
    When search query="exemplo"
    Then verify search results

  Scenario: Search with no results
    Given navigate page="pesquisa"
    When search query="termo_inexistente"
    Then verify no results

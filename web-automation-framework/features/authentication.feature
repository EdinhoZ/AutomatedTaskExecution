# language: en

Feature: Authentication

  Scenario: Valid credentials
    Given navigate page="login"
    When fill element="username" value="utilizador_teste"
    And fill element="password" value="senha_válida"
    And click element="botão de login"
    Then verify visible element="área autenticada"

  Scenario: Invalid credentials
    Given navigate page="login"
    When fill element="username" value="utilizador_teste"
    And fill element="password" value="senha_inválida"
    And click element="botão de login"
    Then verify visible element="erro de autenticação"

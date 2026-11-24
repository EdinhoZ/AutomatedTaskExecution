# language: en

Feature: Form submission

  Scenario: Submit a valid form
    Given navigate page="formulario"
    When fill element="nome" value="João"
    And fill element="email" value="joao@exemplo.pt"
    And click element="botão de submissão"
    Then verify visible element="mensagem de sucesso"

  Scenario: Submit with empty required field
    Given navigate page="formulario"
    When fill element="email" value=""
    And click element="botão de submissão"
    Then verify visible element="erro de validação do email"
